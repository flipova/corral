[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fconformite.md)

# Conformity

The files follow the conventions of the forge of each repository (the one of its origin).

Conformity compares each repository with the Corral baseline. **Check the whole fleet** fills the matrix; clicking a repository opens its detail.

| Check | Passes when | Fix offered |
|---|---|---|
| Cloned | the folder is a git clone | Clone (Repositories screen) |
| Origin | an `origin` remote exists | to do by hand |
| README | `README.md` exists | a minimal README with the name of the repository |
| LICENSE | a license file exists | proprietary license by default, MIT if `CORRAL_LICENSE=MIT`, in the name of `entity` of `legal/profile.json` (or of the organization) |
| .env ignored | `.gitignore` covers `.env` and `.env.*` | the lines added to `.gitignore` |
| No tracked .env | no `.env` file is tracked by git | to do by hand (`git rm --cached`) |
| ENVIRONMENT.md | the document of the variables exists | generated from the vault (unlocked) |
| Dependency updates | GitHub: `.github/dependabot.yml` or a Renovate configuration; other forges: a Renovate configuration | GitHub: Dependabot per detected ecosystem (npm, pip, cargo, gomod, composer, bundler, docker); GitLab, Gitea, Forgejo: `renovate.json` (a Renovate bot must run for the repository) |
| CODEOWNERS | `CODEOWNERS` at the root, in `docs/`, `.github/`, `.gitlab/` or `.gitea/` | `* <CORRAL_OWNER>` in `.github/`, `.gitlab/` or `.gitea/` depending on the forge |
| CI contract | `ci/ci.yml` exists | from the Pipelines screen |
| Pipeline | the file of the forge carries the `# corral-pipeline` marker: `.github/workflows/release.yml` (GitHub), `.gitea/workflows/release.yml` (Gitea), `.forgejo/workflows/release.yml` (Forgejo), `.gitlab-ci.yml` (GitLab) | from the Pipelines screen (`corral ci sync`) |
| One workflow | `.github/workflows/` holds the pipeline generated from `ci/ci.yml` (header `# corral-pipeline`) and, beside it, only the workflows `ci/ci.yml` names in `companions`; any other (former Corral, former release workflow) runs alongside on the same events. One that is named and missing is said too | the others are deleted, after a question that lists them; what they did is declared in `ci/ci.yml`; to commit afterwards |
| Guard | the `# corral-guard` pre-commit hook is installed | a hook that refuses commits on the default branch (`CORRAL_ALLOW_DEFAULT=1` to force), `.env` files (except `.env.example`) and private keys |
| Up to date | neither behind the upstream nor in conflict | Pull |

**A workflow beside the pipeline.** What no step can do keeps its own file: a schedule (a nightly backup), a build on demand, a build of every branch. `ci/ci.yml` names it, with the reason:

```yaml
companions:
  backup.yml: the nightly backup of the database, on a schedule
```

Corral never writes nor deletes it. After this change, `corral ci sync`: the pipeline remembers the contract it was generated from.

The settings of the forge itself (branch rules, Dependabot alerts, secret scanning…) are checked and applied by the *forge-settings* plugin, from the Security screen.

## Fix

**Write the missing files** creates each file directly at its place, under its name, depending on the forge of the repository: README, LICENSE, `.gitignore` completed (never replaced), ENVIRONMENT.md from the vault, Dependabot or Renovate, CODEOWNERS, `ci/ci.yml` contract proposed from the stack of the project, pipeline generated from the contract, pre-commit guard. An existing file is never overwritten; a file that needs a value (`CORRAL_OWNER` for CODEOWNERS) is left aside with the reason. Nothing is committed: the files appear in **Changes**.

Checks marked with a dot (·) do not apply (for example a repository that is not cloned).

## As commands

```
corral doctor                     # the whole fleet
corral conform --repo flipova.api # one repository
corral conform --repo flipova.api --fix
```
