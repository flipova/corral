[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Freglages.md)

# Settings checklist

What there is to set for Corral to work, in order, and where each thing goes. Nothing here is asked twice: a setting has one place.

## 1. On each computer

| What | How | Check |
|---|---|---|
| Git, with your name and email | `git config --global user.name "…"`, `git config --global user.email "…"` | `git config --list` |
| Git signed in to the forge | https: the credential manager asks at the first clone; ssh: your key on the forge and `CORRAL_GIT_PROTOCOL=ssh` | a `git clone` that works |
| A token of the forge, for its API | home, **Sign in**, or `corral forge login`; the scopes are in `docs/forges.md` | `corral forge` |
| The passphrase of the vault | asked at the first use; **Remember** keeps it in `~/.corral/key` | the vault opens |

The token and the sign-in of git are two different things: Corral lists and creates with the token, git clones and pushes with its own sign-in.

## 2. In the starter folder

| File | Needed | What it holds | In git |
|---|---|---|---|
| `repos.txt` | yes | the repositories of the fleet | yes |
| `corral.env` | often empty | what this workspace sets differently; the organization and the host only while the folder has no git remote, or when they differ from it | no |
| `corral.vault` | as soon as there is a secret | the values, encrypted | no |
| `corral.policy.json`, `corral.work.json`, `corral.licenses.json` | no | roles, types of work, allowed licenses | yes |
| `corral.plugins.json` | written by Corral | the enabled plugins and their fingerprint | yes |
| `corral.vault-places.json` | Publish, *Vault and forge* | the place chosen for a key of the vault: names, no value | yes |
| `product.organization.json`, `legal/profile.json` | for the documents | the organization, the holder of the rights | yes |

**Project files** creates each `.json` with every key and its explanation.

## 3. On the forge, for each repository

Only what the **pipelines** read goes on the forge. `ci/CI.md` of a repository lists exactly what its own pipeline reads. The usual ones:

| Name | Kind | Needed when | Level on GitHub |
|---|---|---|---|
| `CORRAL_RUNS_ON` | variable | the jobs run on your own runners: `["self-hosted","linux","corral"]`; the *CI runners* plugin writes it | repository |
| `CORRAL_PACKAGES_TOKEN` | secret | private packages of the organization are installed (`read:packages`) | repository, and Dependabot |
| `ORG_READ_TOKEN` | secret | `package.json` depends on private repositories through git, and the contract uses `git-auth` (contents: read) | repository, and Dependabot |
| `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` | secrets | the contract uses `supabase-deploy` | `staging` and `production` |
| `SUPABASE_PROJECT_ID` (or the name your contract passes) | variable | same | `staging` and `production` |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | secret, variable | the contract uses `cloudflare-pages` or `cloudflare-workers` | by environment, or repository when the value is the same |
| `EXPO_TOKEN` | secret | an `expo-…` sub-workflow | by environment, or repository |
| `NPM_TOKEN`, `PYPI_TOKEN` | secrets | publishing from Gitea or Forgejo, or without trusted publishing | repository |
| `CARGO_REGISTRY_TOKEN`, `OVSX_PAT` | secrets | publishing to crates.io, to Open VSX | repository |
| `CORRAL_PUSH_TOKEN` | secret | GitLab: a new version and the repairs push with it (`write_repository`); optional on Gitea and Forgejo | the CI/CD variables of the project |

Optional variables of the pipeline, set on the forge when wanted and never said to be missing: `CORRAL_KEEP_VERSIONS`, `CORRAL_UPDATE_TAGS`, `CORRAL_REVERIFY_TAGS`, `CORRAL_APPLY_FIXES`, `CORRAL_REGISTRY`, `CORRAL_PAGES_BRANCH`.

**How**: put the values in the vault, then **Publish** (or `corral vault publish --repo <name> --env staging`, then `--env prod`). Corral reads the workflows and puts each key at its level.

**Settings of the forge itself** (branch and tag protection, alerts, read-only token of the workflows, pull requests allowed to the workflows, which the repairs of a pipeline need): the *forge-settings* plugin shows each one with its state and applies it after a confirmation.

## 4. What does not go on the forge

| What | Its place |
|---|---|
| A secret the application reads when it runs (Stripe, email, captcha, a key between two services) | the platform that runs it: Supabase, Cloudflare, Vercel… **Hosting platform…** (*vault-cloud* plugin) sends it there from the vault |
| A setting that changes while the application is live (maintenance, a feature switched on) | the application or its database, not a variable of a pipeline |
| A public address, the name of a project | the repository, or a plain value of the vault when it changes with the environment |

A key of the vault that no workflow names is not sent by **Publish**, which says so. On GitHub, versions of Corral before 3.2.16 sent the whole vault: **Vault and forge** shows those copies as *not read by the pipelines*. The column **In the code** says where each one is used, if it is.

## 5. In VS Code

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

## 6. Check

```
corral forge          # connected, as whom
corral env state      # every key and where it comes from
corral status         # the clones
corral doctor         # the conformity of each repository
corral vault          # what the vault holds, names only
```

Then **Vault and forge** (Vault screen or home): *missing on the forge* is to publish, *not in the vault* is to fill, the rest is to tidy.
