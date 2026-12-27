[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fforges.md)

# The forges

Corral manages a fleet on **GitHub** (github.com and GitHub Enterprise Server), **GitLab** (gitlab.com and self-hosted, subgroups included), **Gitea** and **Forgejo** (Codeberg included). The fleet goes through the **HTTP API** of the forge: no forge CLI is needed.

## Which forge

| Setting | Role |
|---|---|
| `CORRAL_HOST` | the host (`github.com`, `gitlab.com`, `codeberg.org`, `git.my-company.com`…). Empty: the host of the git origin of the starter folder, else github.com |
| `CORRAL_ORG` | the organization, the group (or `group/subgroup` on GitLab) or the user. Empty: the owner of the origin of the starter folder |
| `CORRAL_FORGE` | `github`, `gitlab`, `gitea` or `forgejo`, when the host is not enough |
| VS Code setting `corral.forgeTypes` | the same, host by host (`{ "git.my-company.com": "gitlab" }`) |
| `CORRAL_API_URL` | the address of the API when it is not at the usual place |
| `CORRAL_GIT_PROTOCOL` | `https` (default) or `ssh` to clone |

Without an indication, the host decides: `github` → GitHub, `gitlab` → GitLab, `codeberg` or `forgejo` → Forgejo, `gitea` → Gitea, any other host → Gitea (compatible API).

## The token

Corral takes the first one found:

1. `CORRAL_TOKEN`, then the variable of the forge (`GITHUB_TOKEN`, `GH_TOKEN`, `GITLAB_TOKEN`, `GL_TOKEN`, `GITEA_TOKEN`, `FORGEJO_TOKEN`), in the environment of VS Code then in `corral.env`;
2. the token saved in the secret storage of VS Code (`corral forge login`, shared with the repository screens);
3. on GitHub only, the GitHub CLI login when there is one (`gh auth token`).

**Sign in** (home, Fleet view, `corral forge login`) opens, as you choose, a hidden input, the token creation page of the forge, or the GitHub CLI login.

| Forge | Rights of the token |
|---|---|
| GitHub | `repo`, `workflow`, `read:org` (classic token), or a fine-grained token with administration, secrets, variables, environments and contents of the repository |
| GitLab | `api` |
| Gitea, Forgejo | read and write on the repositories and the organization |

The token is for the API. Git authenticates on its own: credential manager for https, ssh key for ssh. The token is never written in a URL or in a remote.

## What each forge does

| Action | GitHub | GitLab | Gitea / Forgejo |
|---|---|---|---|
| Clone | yes | yes | yes |
| Create a repository (organization or user) | yes | yes (group or personal namespace) | yes |
| List the repositories missing from repos.txt | yes | yes | yes |
| Delete a repository | yes (`delete_repo` or *Administration*) | yes (owner) | yes (owner) |
| Publish the vault per environment | `staging`, `production` environments | `environment_scope` | the name of the environment after the key: `NPM_TOKEN__STAGING`, `NPM_TOKEN__PRODUCTION` |
| Dependency updates offered | Dependabot | Renovate | Renovate |
| Pipeline generated from `ci/ci.yml` | `.github/workflows/release.yml` | `.gitlab-ci.yml` | `.gitea/workflows/release.yml`, `.forgejo/workflows/release.yml` |
| Start a workflow, rerun, cancel, read the log | yes | yes (one pipeline per project) | yes; cancelling a run through the API exists on Forgejo 16 and later, not on Gitea |
| Releases | drafts | no drafts: a release is public as soon as it exists | drafts |
| Prepare a delivery (pull request, checks, merge, cleanup) | yes | yes | yes |
| Protect the branches and the release tags | rulesets | protected branches and tags; required approvals need a paid plan | branch and tag protections, required approvals |
| Runners: install, register, remove | yes | yes | yes; Forgejo 15 and later: registered by Corral, nothing to copy |
| Runner routing and monitoring | `CORRAL_RUNS_ON` | shared runners on or off | `CORRAL_RUNS_ON` |

The repository screens (Source, Pull requests, Issues, Pipelines, Versions, Security) work on the four forges, GitHub Enterprise Server included. On github.com they go through the GitHub CLI, elsewhere through the API with the token of the forge. What a forge cannot do is said in words, with the page where to do it.

## What a pipeline does on each forge

One contract, `ci/ci.yml`, and one pipeline per forge with the same jobs in the same order: model integrity, checks, security, deliveries, documentation, release, summary. **Workflow preview** offers the forge of the repository first.

| | GitHub | GitLab | Gitea / Forgejo |
|---|---|---|---|
| New version | *Run workflow* | *New pipeline* with the variable `release`; needs `CORRAL_PUSH_TOKEN` (project access token, `write_repository`) | *Run workflow*; `CORRAL_PUSH_TOKEN` optional |
| Secrets of an environment | `environment:` | scope of the CI/CD variable | `NAME__STAGING` read first, then `NAME` |
| npm, PyPI | trusted publishing, no token | trusted publishing, no token | secrets `NPM_TOKEN`, `PYPI_TOKEN` (npm and PyPI trust no other forge) |
| Container image | `ghcr.io`; Enterprise: `containers.<host>` | the registry of the project | the registry of the forge (another one: `CORRAL_REGISTRY`, `REGISTRY_USER`, `REGISTRY_TOKEN`) |
| npm packages of the organization | GitHub Packages | the package registry of GitLab | the package registry of the forge |
| Documentation site | GitHub Pages | GitLab Pages | the branch `pages` (served by Codeberg Pages; `CORRAL_PAGES_BRANCH` for another) |
| Files of the release, `SHA256SUMS`, notes | yes | yes (files kept in the package registry of the project) | yes |
| A step repaired by its `fix` | pull request | merge request; needs `CORRAL_PUSH_TOKEN` | pull request |
| A tag already verified by its pull request | checks skipped | checks run again | checks skipped |
| Runner of the jobs | `CORRAL_RUNS_ON`, else `ubuntu-latest` | the runners of the project; a project runner must accept untagged jobs | `CORRAL_RUNS_ON`, else `ubuntu-latest` (Gitea) or `docker` (Forgejo) |

Every sub-workflow of the registry exists on every forge, except the two that need a service only GitHub has: `codeql` (use `semgrep`) and `dependency-review` (use `trivy`). Generating a pipeline that uses them elsewhere says so.

**Codeberg.** Turn Actions on in the settings of the repository, then set `CORRAL_RUNS_ON` to the label of your runner (`"docker"` when it is not set) or of the runners Codeberg gives you access to.

**A repository that changes forge.** Generate its pipeline again, delete the file of the former forge, and publish the vault again.

## As commands

```
corral forge           # which forge, which namespace, signed in as whom
corral forge login     # save a token (hidden input)
corral forge logout    # forget the saved token
corral repos remote    # the repositories of the forge missing from repos.txt
corral init app        # create the repository on the forge, add it, clone it
```

## Where the pipelines run

Every job of a pipeline Corral generates for GitHub reads its runner from the variable `CORRAL_RUNS_ON`, except for a pull request from a fork, which always runs on GitHub's machines: `runs-on: ${{ fromJSON((github.event.pull_request.head.repo.fork && '"ubuntu-latest"') || vars.CORRAL_RUNS_ON || '"ubuntu-latest"') }}`. Unset, the jobs run on GitHub's machines (free for public repositories, counted against the included minutes for private ones). Set to `["self-hosted","corral"]`, they run on your own runners, free whatever the repository. The value is read at each run: switching needs no regeneration.

The **runners** plugin of the library does it in one click: it sets the variable on the repositories of the fleet: the private ones by default, all of them (public ones too, asked first), a selection, or one by one (on the free plan of GitHub, a variable of the organization does not reach private repositories, so each repository carries its own); it installs the official runner on this computer (checked against the SHA-256 of its release, registered for the organization with the label `corral`, started as a service on Linux and macOS); and it says when no runner is online, since the jobs then wait. A runner needs Docker for the jobs that run in an image and for the local Supabase of a backend.

**A few runners for many repositories.** GitHub gives each job to the first free runner, in the order the jobs were created, whatever their repository: it has no way to say "this runner stays with this pipeline". A pipeline cut into four jobs therefore goes back to the queue four times, and between two of its jobs the runner works for another repository. `gather: true` at the top of `ci/ci.yml` (then `corral ci sync`) makes one job of what can follow on the same machine:

| Job | With `gather: true` |
| --- | --- |
| integrity | its steps open the first verify job, when that is one job (one version in `runtimes`, no parallel lanes) |
| verify of the next track | continues the same job, without doing its setup twice, unless it has parallel lanes |
| security | its steps close the last verify job, after a clean checkout |
| deliver | unchanged: each has its environment, its secrets, its approvals |
| summary | on a tag only |

The security steps then run in a job that may hold a wider token than theirs (`contents: write` when a step repairs the code). On GitHub's machines, where each job gets a machine at once, keep the default.

## GitHub API quota and large inventories

Corral's GitHub client serializes requests per API host, coalesces identical pending GETs, uses conditional GETs (ETags) and short-lived in-memory metadata, and spaces writes by at least one second. A rate-limit response pauses further requests to that API until the reset or retry-after instant; no mutation is retried automatically. A partial CI inventory is not proof that a secret is absent. The Vault audit must not offer cleanup or publication from incomplete data.

Default GitHub publication selects only keys referenced by workflows or Dependabot. Runtime-only variables and OAuth provider credentials belong to their actual provider, not to GitHub Actions. If a batch fails after some writes, inspect the remote state before retrying.

Check your authenticated user quota locally: `gh api rate_limit --jq '.resources.core | {limit, remaining, reset}'`. Personal access tokens and GitHub CLI user credentials generally share the same user's quota; creating another PAT does not increase it. A properly scoped GitHub App installation token has its own installation quota and expiry; configure the installation for the organization and rotate tokens using an approved credential manager, rather than trying to evade a rate limit. See [GitHub REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) and [REST API best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api).
