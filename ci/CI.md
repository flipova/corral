<!-- corral-ci-docs: written by Corral from ci/ci.yml, with the pipeline. Do not edit it: edit ci/ci.yml. -->
# The pipeline of corral

- [Part 1 · How the pipelines of Corral work](#part-1--how-the-pipelines-of-corral-work)
- [Part 2 · The pipeline of corral](#part-2--the-pipeline-of-corral)
- [Part 3 · The graph](#part-3--the-graph)

## Part 1 · How the pipelines of Corral work

The pipeline file (`.github/workflows/release.yml`, or `.gitlab-ci.yml`) is **the same skeleton in every repository**. What belongs to a project lives in two places:

- **`ci/ci.yml`**, the *contract*: one entry per step (install, lint, test, deliver…), each a command, a script, a sub-workflow or an explicit skip;
- **`ci/lib/<name>/`**, the *sub-workflows*: small actions copied from the registry of Corral into the repository. A tag always runs the sub-workflows of its own commit, and a third-party action is named in one place, pinned by commit SHA.

The pipeline is **generated** from the contract and carries its fingerprint. After an edit of the contract, generate the pipeline again (Corral › the repository › Pipelines › *Workflow preview*) and commit both; the job `model integrity` fails when they disagree and says which one moved.

### The life of a run

| Event | What runs |
| --- | --- |
| pull request | integrity, the checks of every track, the security job (not for Dependabot), the build of the documentation. Nothing is published. |
| *Run workflow* with a new version | the next version is computed from the tags, written into the manifests, committed and tagged; the pipeline then starts on the tag |
| tag | the same checks (skipped when the pull request already passed them on the very same files), then the deliveries, then the GitHub release with its files and `SHA256SUMS` |
| *Run workflow*, checks only | as a pull request |

A tag says its channel: `-alpha.N`, `-beta.N`, `-rc.N` are prereleases, anything else is `latest`. The deliveries receive `RELEASE_VERSION`, `RELEASE_CHANNEL` and `RELEASE_TAG`.

### The contract

```yaml
version: 3
tracks:
  main:
    steps:
      install:
        run: npm ci
      lint:
        script: ci/scripts/lint.sh
        args: "--strict"
      typecheck:
        skip: no type checker in this project
      audit:
        run: npm audit --audit-level=high
        blocking: false
      sast:
        use: ci/lib/semgrep
      deliver:
        skip: "not deployed: name a delivery sub-workflow to deploy (corral ci libs)"
```

| Key | Required | Value | Meaning |
| --- | --- | --- | --- |
| `version` | yes | the number 3 | Version of the contract format. |
| `environments` | no | mapping channel → GitHub environment (channels: alpha, beta, rc, latest) | Which GitHub environment the `deliver` job runs in, by release channel (default: production for every tag). With `alpha: staging`, `beta: staging`, `rc: staging`, `latest: production`, a prerelease tag delivers with the secrets and variables of the staging environment and a stable tag with those of production. A channel left out takes the `latest` one. |
| `image` | no | a container image (verify job), or { verify, deliver } | Runs the job INSIDE this image (GitHub: `container:`, GitLab: `image:`), so any language or toolchain works with nothing installed by the pipeline: JDK, .NET, Ruby, PHP, Elixir, Dart, Swift, C/C++… The image needs a shell and git (or `actions/checkout` falls back to an archive download). `image: maven:3.9-eclipse-temurin-21` is the verify job; `{ verify: …, deliver: … }` sets both. The security and docs jobs stay on the runner. Default: the runner itself. |
| `env` | no | mapping NAME: value | Variables of the verify and deliver jobs (a step’s own `env` adds to them). Single-line values; secrets as `${{ secrets.NAME }}` on GitHub. |
| `services` | no | mapping name → { image, env?, ports? } | Service containers next to the verify job (a database, a queue, a mock server…), reachable by their name. Up to 5. |
| `runtimes` | no | list of 1 to 6 runtime versions, like [22, 24] | The versions of the language runtime the verify job runs on (one job per version). Default: the model’s own matrix. Set it to what your dependencies really support, for example the versions of the `engines` field. |
| `dependencies` | no | mapping { branch: &lt;name> } | An intermediary branch for dependency updates (Dependabot). Its pull requests go to that branch instead of the default one, where the verify job is ADVISORY (a failure does not block them), so an update is never stuck on its own incompatibility. A pull request from that branch to the default branch then runs the whole blocking pipeline, repair-by-`fix` included: and is where an incompatibility is corrected before it can reach production. `corral work deps` keeps the branch and that pull request in order. |
| `tracks` | yes | ordered mapping track name → { steps, parallel? } (1 to 6 tracks) | The pipeline in its order: each track runs after the previous one (its own verify and deliver jobs), with its `steps`, one entry per step, a step left out is not run, and its `deliver` (required: a sub-workflow, a command, or skip, which deploys nothing). One track is the plain pipeline. The security and docs steps run once for the repository: they go in the first track. |
| `tracks.<name>.parallel` | no | mapping lane → { steps } (2 to 6 lanes) | Lanes that run side by side inside one track (a Docker image and a static site, say): each lane lists only the steps that differ from the track’s; its jobs become a matrix over the lanes. |

#### A step

One of **run | script | use | skip**, plus optional keys.

| Mode | Value | Goes with | What it does |
| --- | --- | --- | --- |
| `run` | text | - | a shell command written as is into the workflow |
| `script` | relative path, no spaces, no “..” | `args` | a script of the repository (the interpreter is chosen from its extension: .sh .bash .mjs .js .cjs .py .rb .ps1 .pl) |
| `use` | ci/lib/&lt;name> | `with` | a sub-workflow of the local registry (corral ci libs) |
| `skip` | text (the reason is required) | - | the step does not apply, and why |

| Key | Value | Meaning |
| --- | --- | --- |
| `args` | text | Arguments of a `script` (only with script). |
| `with` | mapping name: value (text, number or boolean) | Inputs of a `use` sub-workflow (only with use). |
| `env` | mapping NAME: value | Environment of the step; NAME in capitals, single-line text values. |
| `fix` | text | The command that repairs what this step reports (a formatter, `eslint --fix`, a code generator). Only with run or script, only on verify steps. By default the check runs first; if it fails, the fix runs, then the check runs AGAIN, the step passes only if that second check passes, and it warns that the repair exists in the runner only (apply it in your branch: `corral code fix`). |
| `fix-first` | true \| false | Run the fix BEFORE the check (then the check is the proof). For deterministic repairs where the result, not the failure, is what matters. |
| `registry` | npm \| pypi \| crates \| goproxy \| rubygems \| nuget \| packagist \| maven | deliver only, with run or script: the registry the command publishes to, so the release reads the version back there. A delivery sub-workflow says it itself (npm-publish → npm). |
| `blocking` | true \| false | A failing step stops the pipeline (default true; false for update, audit, sbom, pentest). |

#### The steps

They run in this order. An **optional** step exists only when a project declares it.

| Step | Job | Kind | What it does | Blocking | Sub-workflows |
| --- | --- | --- | --- | --- | --- |
| `access` | verify | optional | authenticate to the private git dependencies, before the install | yes | `git-auth` |
| `install` | verify | standard | install the dependencies | yes | `node-install` |
| `update` | verify | optional | bring chosen dependencies to their latest published version (never blocks) | no | `npm-update-scoped` |
| `format` | verify | standard | check the formatting | yes | - |
| `lint` | verify | standard | lint | yes | - |
| `workflows` | verify | optional | the workflow files themselves are valid (actionlint) | yes | `actionlint` |
| `typecheck` | verify | standard | type-check | yes | - |
| `codegen` | verify | optional | generated files are in step with their source (schema, types, clients) | yes | `drizzle-drift` |
| `test` | verify | standard | run the tests | yes | - |
| `db` | verify | optional | check the database (migrations, lint, tests) | yes | `supabase-db` |
| `build` | verify | standard | build | yes | `docker-build` |
| `protect` | verify | optional | protect the built code (obfuscation, no source maps), then prove it still works | yes | `protect-js` |
| `audit` | verify | standard | audit the dependencies | no | - |
| `sast` | security | standard | static analysis | yes | `semgrep` |
| `secrets` | security | standard | secret scan | yes | `secrets` |
| `sbom` | security | standard | software bill of materials | no | `sbom` |
| `codeql` | security | optional | deep static analysis (data flow) | yes | `codeql` |
| `deps` | security | optional | what a pull request changes in the dependencies (known vulnerabilities, licences) | yes | `dependency-review` |
| `vulns` | security | optional | vulnerabilities, secrets and misconfigurations found in the files | yes | `trivy` |
| `pentest` | security | optional | penetration test (opt-in: a sub-workflow or a command of your own) | no | - |
| `deliver` | deliver | optional | publish the package (replaces the model’s default publication) | yes | `cloudflare-pages`, `cloudflare-workers`, `crates-publish`, `docker-push-ghcr`, `expo-eas-build`, `expo-eas-update`, `expo-web`, `go-proxy`, `npm-publish`, `npm-publish-private`, `publish-github-packages`, `pypi-publish`, `supabase-deploy`, `vscode-marketplace` |
| `docs` | docs | optional | build the documentation site (published to GitHub Pages after the delivery of a tag) | yes | `docs-site` |

#### Rules

- A step name must be one of the steps above; any other key is refused. `access`, `workflows`, `db`, `codegen`, `codeql`, `deps`, `vulns`, `deliver` and `docs` are optional: they are never proposed, and exist only when declared (corral ci add &lt;name>).
- `deliver` replaces the model’s publication (npm publish --provenance --access public): use it for a private package, another registry or a deployment. It works on every forge. `deliver: { skip: "not published (documentation site)" }` declares that the project is not published to any registry (npm, PyPI, crates…): the job publishes nothing, the release does not look for the package on a registry, and the tag and the GitHub release are the delivery.
- Untrusted GitHub expressions (event data, branch name, actor, inputs) are refused in run and args: pass them through env.
- The commands are written into .github/workflows/release.yml (or .gitlab-ci.yml); after editing, run corral ci sync, otherwise the pipeline’s integrity check and `corral release doctor` report the difference.

### Installed environments and versions

`node-install` keeps the installed environment. Same lock file, same `package.json`, same Node.js: the `node_modules` of the last time are put back in seconds and npm is not run. Something changed: the last environment is put back and npm installs only the difference. A tag only accepts the very same installation. On your own runner the environments stay on its disk; on GitHub’s machines they go through the cache of the repository.

`npm-update-scoped` then brings the packages of the ecosystem to the version of the **release channel**:

| Run | Takes the highest of |
| --- | --- |
| tag `-alpha` | `alpha`, `beta`, `rc`, `latest` |
| tag `-beta` | `beta`, `rc`, `latest` |
| tag `-rc` | `rc`, `latest` |
| stable tag, branch, pull request | `latest` (another channel per branch with `branches: "dev=beta"`) |

One package can be aimed at something else with `tags`, the last rule that matches winning:

| Rule | Effect |
| --- | --- |
| `@scope/lib=rc` | the dist-tag `rc`, exactly, in every run |
| `@scope/lib=rc+` | the highest of `rc` and `latest`, in every run |
| `@scope/lib:latest=latest` | only in stable runs |
| `@scope/*:alpha=beta+` | every package of the scope, in alpha runs |
| `@scope/lib=1.4.2` | that version |
| `@scope/lib=keep` | the version of the lock file |

### What steers a run without editing anything

| Name | Where | Effect |
| --- | --- | --- |
| `CORRAL_RUNS_ON` | variable | The runners of every job, as JSON: `["self-hosted","corral"]`. Not set: GitHub’s machines. A pull request from a fork always runs on GitHub’s machines. The plugin *CI runners* sets it. |
| `CORRAL_KEEP_VERSIONS` | variable | `true`: the `update` step leaves the versions of the lock file (pass it to `keep`). |
| `CORRAL_UPDATE_TAGS` | variable | Rules of the `update` step without editing the contract, when the contract passes it to `tags`: `@scope/lib=rc`. |
| `CORRAL_REVERIFY_TAGS` | variable | `true`: a tag runs the checks again even when its pull request passed them on the same files. |
| `CORRAL_APPLY_FIXES` | variable | `false`: a step repaired by its `fix` stays repaired in the runner only, no pull request is opened. |
| `CORRAL_ENV_STORE` | environment of your own runner | The folder where the installed environments are kept, shared by the runners of the computer. Not set: beside the work folders of the runner. |
| `CORRAL_PACKAGES_TOKEN` | secret | A token with `read:packages`, for the private packages of the organization. |

In the last commit message, or in the title of the pull request:

- `[skip ci]`: GitHub starts nothing.
- `[keep versions]`: the `update` step leaves the versions of the lock file.
- `[fresh install]`: the installed environment is not put back: everything is installed from nothing.

### The registry of sub-workflows

29 sub-workflows. A copy in `ci/lib/` starts with `# corral-ci-lib <name> v<version> sha256:…`: without that line it is your own and is never touched; with it and unchanged, it follows the registry when the pipeline is generated; edited by hand, it is kept and reported.

| Name | Step | Forges | What it does |
| --- | --- | --- | --- |
| `actionlint` | `workflows` | github, gitlab, gitea, forgejo | Workflow files (actionlint) |
| `cloudflare-pages` | `deliver` | github, gitlab, gitea, forgejo | Cloudflare Pages deployment |
| `cloudflare-workers` | `deliver` | github, gitlab, gitea, forgejo | Cloudflare Workers deployment (wrangler) |
| `codeql` | `codeql` | github | Deep static analysis (CodeQL) |
| `crates-publish` | `deliver` | github, gitlab, gitea, forgejo | crates.io |
| `dependency-review` | `deps` | github | Dependency review of a pull request |
| `docker-build` | `build` | github, gitlab, gitea, forgejo | Docker image builds (nothing published) |
| `docker-push-ghcr` | `deliver` | github, gitlab, gitea, forgejo | Docker image published to ghcr.io |
| `docs-site` | `docs` | github, gitlab, gitea, forgejo | Documentation site (build, then GitHub Pages) |
| `drizzle-drift` | `codegen` | github, gitlab, gitea, forgejo | Drizzle: migrations in step with the schema |
| `expo-eas-build` | `deliver` | github, gitlab, gitea, forgejo | Expo builds for Android and iOS (EAS Build) |
| `expo-eas-update` | `deliver` | github, gitlab, gitea, forgejo | Expo over-the-air update (EAS Update) |
| `expo-web` | `deliver` | github, gitlab, gitea, forgejo | Expo web export and EAS Hosting deployment |
| `git-auth` | `access` | github, gitlab, gitea, forgejo | Read access to private git dependencies |
| `go-proxy` | `deliver` | github, gitlab, gitea, forgejo | Go module proxy |
| `node-install` | `install` | github, gitlab, gitea, forgejo | Node.js install (environment kept between pipelines, GitHub Packages, git fallback) |
| `npm-publish` | `deliver` | github, gitlab, gitea, forgejo | npm, public package with provenance |
| `npm-publish-private` | `deliver` | github, gitlab, gitea, forgejo | Private npm publication (npmjs) |
| `npm-update-scoped` | `update` | github, gitlab, gitea, forgejo | Update chosen dependencies, by release channel (pattern) |
| `protect-js` | `protect` | github, gitlab, gitea, forgejo | Code protection (JavaScript obfuscation) |
| `publish-github-packages` | `deliver` | github, gitlab, gitea, forgejo | Private npm publication (GitHub Packages) |
| `pypi-publish` | `deliver` | github, gitlab, gitea, forgejo | PyPI (trusted publishing) |
| `sbom` | `sbom` | github, gitlab, gitea, forgejo | Software bill of materials (Syft) |
| `secrets` | `secrets` | github, gitlab, gitea, forgejo | Secret scan (gitleaks) |
| `semgrep` | `sast` | github, gitlab, gitea, forgejo | Static analysis (Semgrep) |
| `supabase-db` | `db` | github, gitlab, gitea, forgejo | Supabase database (migrations, lint, pgTAP, types) |
| `supabase-deploy` | `deliver` | github, gitlab, gitea, forgejo | Supabase deployment (migrations and Edge Functions) |
| `trivy` | `vulns` | github, gitlab, gitea, forgejo | Vulnerabilities, secrets and misconfigurations (Trivy) |
| `vscode-marketplace` | `deliver` | github, gitlab, gitea, forgejo | VS Code extension: Marketplace and Open VSX |

<details>
<summary><code>actionlint</code> · Workflow files (actionlint)</summary>

Checks the repository's own workflow files, expressions, shell scripts, action inputs, permissions, with actionlint run from its container image. The workflow generated by Corral is excluded by default (it has its own integrity check).

Needs: Docker on the runner (ubuntu-latest has it).

| Input | Meaning |
| --- | --- |
| `exclude` | regular expression of files to skip (default release\.yml$) |

</details>

<details>
<summary><code>cloudflare-pages</code> · Cloudflare Pages deployment</summary>

Deploys a directory of static files to Cloudflare Pages (wrangler pages deploy). A stable tag is deployed to the production branch of the Pages project, a prerelease tag (alpha, beta, rc) to a preview deployment named after its channel.

Needs: A Cloudflare API token that can edit Pages (secret), the account identifier (variable) and a Pages project. Set create-project to true with an explicit account identifier to create a missing project before deployment. It publishes a built directory: when the pipeline's deliver job does not build already, the install and build steps of ci/ci.yml run first.

| Input | Meaning |
| --- | --- |
| `api-token` | pass it as ${{ secrets.CLOUDFLARE_API_TOKEN }} |
| `account-id` | pass it as ${{ vars.CLOUDFLARE_ACCOUNT_ID }} |
| `project-name` | name of the Pages project |
| `create-project` | create a missing Pages project in account-id (default false) |
| `directory` | build output (default dist) |
| `production-branch` | default main |
| `working-directory` | default . |
| `version` | wrangler version (default 4.158.0) |

</details>

<details>
<summary><code>cloudflare-workers</code> · Cloudflare Workers deployment (wrangler)</summary>

Deploys a Cloudflare Worker with wrangler (wrangler deploy). The Worker version is tagged with the release version. Credentials come from the GitHub environment of the delivery, so staging and production can use different accounts or Wrangler environments. With `d1-migrations` it first applies the D1 migrations (wrangler d1 migrations apply --remote), so the new code never meets the old schema; a database created at the first deployment (binding without database_id) is migrated right after it. A static site is served by a Worker with assets (the way Cloudflare recommends instead of Pages): give assets (the built folder) and name, and a configuration is written for the run when the repository has none; unknown paths answer index.html (spa). A prerelease tag (alpha, beta, rc) uploads a version with a preview address (&lt;channel>-&lt;worker>.&lt;subdomain>.workers.dev) and leaves production as it is.

Needs: A Cloudflare API token that can edit Workers (secret), the account identifier (variable), and either a wrangler configuration file or, for a static site, assets and name.

| Input | Meaning |
| --- | --- |
| `api-token` | pass it as ${{ secrets.CLOUDFLARE_API_TOKEN }} |
| `account-id` | pass it as ${{ vars.CLOUDFLARE_ACCOUNT_ID }} |
| `working-directory` | default . |
| `config` | wrangler configuration file (default: found by wrangler) |
| `env` | wrangler environment, e.g. ${{ vars.WRANGLER_ENV }} (default: top level) |
| `version` | wrangler version (default 4.158.0) |
| `keep-vars` | true or false (default false) |
| `dry-run` | true or false (default false) |
| `d1-migrations` | D1 databases (binding or name, separated by spaces) migrated before the deployment, e.g. DB (default: none) |
| `name` | Worker name for a static site without wrangler configuration |
| `assets` | static site: built folder served by the Worker (e.g. dist) |
| `spa` | static site: unknown paths answer index.html (default true) |
| `prerelease` | preview (default) or deploy, for an alpha, beta or rc tag |

</details>

<details>
<summary><code>codeql</code> · Deep static analysis (CodeQL)</summary>

Data-flow analysis that complements Semgrep. Runs the CodeQL queries, keeps the SARIF report as an artifact and fails the step on findings of the chosen level. Nothing is uploaded to GitHub code scanning (no security-events: write, no Advanced Security licence for the upload); the job gets security-events: read, which the action needs to send its status reports (without it, a warning at the end of the job).

Needs: a supported language (JavaScript/TypeScript, Python, Go, Java, C#, Ruby, Rust, Swift…); the analysis takes a few minutes. On a PRIVATE repository GitHub licenses CodeQL as part of GitHub Code Security: check your plan before turning it on (not verified here).

Third-party actions, pinned: `[object Object]`, `[object Object]`, `[object Object]`.

Permissions asked for its job: `security-events: read`.

| Input | Meaning |
| --- | --- |
| `languages` | comma-separated (default javascript-typescript) |
| `queries` | default, security-extended (default) or security-and-quality |
| `fail-on` | error (default), warning or none |

</details>

<details>
<summary><code>crates-publish</code> · crates.io</summary>

Publishes the crate to crates.io with cargo publish and a registry token.

Needs: a crates.io token as a secret (CARGO_REGISTRY_TOKEN) and kind: rust.

| Input | Meaning |
| --- | --- |
| `token` | pass it as ${{ secrets.CARGO_REGISTRY_TOKEN }} |
| `working-directory` | directory of Cargo.toml (default .) |

</details>

<details>
<summary><code>dependency-review</code> · Dependency review of a pull request</summary>

Compares the dependencies a pull request adds or changes with the advisory database and your licence rules, and fails on a known vulnerability. Runs only on pull requests; it never comments on the pull request.

Needs: the dependency graph of the repository: free on public repositories, GitHub Advanced Security on private ones.

Third-party actions, pinned: `[object Object]`.

| Input | Meaning |
| --- | --- |
| `fail-on-severity` | low, moderate, high (default) or critical |
| `deny-licenses` | comma-separated SPDX ids |
| `warn-only` | true or false (default false) |

</details>

<details>
<summary><code>docker-build</code> · Docker image builds (nothing published)</summary>

Builds the image from your Dockerfile and throws it away: a broken Dockerfile fails the pull request, not the release.

Needs: Docker on the runner (ubuntu-latest has it).

| Input | Meaning |
| --- | --- |
| `file` | Dockerfile (default Dockerfile) |
| `context` | build context (default .) |
| `target` | build stage (default: the last) |

</details>

<details>
<summary><code>docker-push-ghcr</code> · Docker image published to ghcr.io</summary>

Builds the image from the Dockerfile and publishes it to the GitHub Container Registry (ghcr.io) with the workflow token, tagged with the release version and the channel (latest, alpha, beta or rc). Nothing to create: access follows the repository.

Needs: Docker on the runner (ubuntu-latest has it) and a Dockerfile; the delivery job is granted packages write.

Permissions asked for its job: `packages: write`.

| Input | Meaning |
| --- | --- |
| `file` | Dockerfile (default Dockerfile) |
| `context` | build context (default .) |
| `image` | image name (default ghcr.io/&lt;owner>/&lt;repository>, lowercase) |
| `target` | build stage (default: the last) |
| `token` | default the workflow token |

</details>

<details>
<summary><code>docs-site</code> · Documentation site (build, then GitHub Pages)</summary>

Builds a documentation site (Docusaurus, MkDocs, VitePress, any static generator: you give the commands) and, on a tag, hands the result to the pages job of the pipeline, which publishes it to GitHub Pages after the delivery of the tag. On a pull request it only builds, so a broken page fails the review.

Needs: Pages enabled on the repository (Settings, Pages, Source: GitHub Actions) and a site that builds from one command.

Third-party actions, pinned: `[object Object]`, `[object Object]`.

| Input | Meaning |
| --- | --- |
| `directory` | site directory (default website) |
| `install` | install command (default npm ci) |
| `build` | build command (default npm run build) |
| `output` | build output, relative to the directory (default build) |
| `node-version` | Node version (default 22, empty keeps the runner’s) |

</details>

<details>
<summary><code>drizzle-drift</code> · Drizzle: migrations in step with the schema</summary>

Runs `drizzle-kit check`, then `drizzle-kit generate` and fails if that produced anything: a schema change committed without its migration. Needs the dependencies installed (the verify job does that).

Needs: the project’s dependencies installed, drizzle-kit among them.

| Input | Meaning |
| --- | --- |
| `config` | Drizzle config file (default drizzle.config.ts) |

</details>

<details>
<summary><code>expo-eas-build</code> · Expo builds for Android and iOS (EAS Build)</summary>

Builds the mobile app on Expo Application Services (eas build) for Android, iOS or both, and optionally submits it to the stores. The build profile follows the release channel (a stable tag uses the production profile, a prerelease tag the preview profile) unless one is given. Without a token the build is skipped with a warning, unless required: true.

Needs: An Expo access token (secret), an eas.json with the build profiles, and store credentials configured on EAS (for iOS: an Apple account linked to the project).

| Input | Meaning |
| --- | --- |
| `token` | pass it as ${{ secrets.EXPO_TOKEN }} |
| `platform` | android, ios or all (default all) |
| `profile` | eas.json build profile (default: production for a stable tag, preview for a prerelease) |
| `wait` | true (default) or false |
| `submit` | true or false (default false): submit to the stores |
| `working-directory` | default . |
| `version` | eas-cli version (default 27.5.0) |
| `required` | true: a missing token fails the release; false (default): a warning, the release goes on |

</details>

<details>
<summary><code>expo-eas-update</code> · Expo over-the-air update (EAS Update)</summary>

Publishes an over-the-air update of the JavaScript of an Expo app (eas update) to the EAS branch of the release channel, without a store release.

Needs: An Expo access token (secret) and an app already configured for EAS Update (expo-updates, a runtime version).

| Input | Meaning |
| --- | --- |
| `token` | pass it as ${{ secrets.EXPO_TOKEN }} |
| `branch` | EAS Update branch (default: production for a stable tag, the channel otherwise) |
| `platform` | android, ios or all (default all) |
| `environment` | EAS environment (default: production or preview by channel, none to omit) |
| `working-directory` | default . |
| `version` | eas-cli version (default 27.5.0) |

</details>

<details>
<summary><code>expo-web</code> · Expo web export and EAS Hosting deployment</summary>

Exports the web build of an Expo app (expo export --platform web) and deploys it to EAS Hosting (eas deploy). A stable tag creates the production deployment, a prerelease tag a preview deployment. With deploy set to false it only exports, so another step can publish the folder.

Needs: An Expo app with web support (react-native-web, Expo Router) and an Expo access token (secret); eas deploy is a preview feature of EAS.

| Input | Meaning |
| --- | --- |
| `token` | pass it as ${{ secrets.EXPO_TOKEN }} |
| `deploy` | true (default) or false (export only) |
| `export-dir` | default dist |
| `environment` | EAS environment (default: production or preview by channel, none to omit) |
| `working-directory` | default . |
| `version` | eas-cli version (default 27.5.0) |

</details>

<details>
<summary><code>git-auth</code> · Read access to private git dependencies</summary>

Lets `npm ci` fetch the private repositories your package.json depends on (git+https://github.com/&lt;org>/&lt;repo>.git). Without it the runner has no right to read them and npm falls back to ssh: "Permission denied (publickey)". The token (a fine-grained personal access token or a GitHub App token with read access to the contents of those repositories) is passed as `with: token: ${{ secrets.ORG_READ_TOKEN }}`; it is masked, kept out of the checkout and used only through git's URL rewriting, ssh and https forms included. Fails early, with the fix, when the token is missing or cannot read the dependencies.

Needs: a secret holding the token (corral vault publish github), declared with `with: token`.

| Input | Meaning |
| --- | --- |
| `token` | token with read access to the private repositories: pass it as ${{ secrets.NAME }} |
| `host` | git host (default github.com) |
| `check` | owner/repo list (space separated) to probe with the token before the install, optional: reads the repositories your package.json names when empty |

</details>

<details>
<summary><code>go-proxy</code> · Go module proxy</summary>

A Go module is published by its tag: asks proxy.golang.org for the tagged version so it is available at once.

Needs: kind: go (the toolchain) and a public module.

</details>

<details>
<summary><code>node-install</code> · Node.js install (environment kept between pipelines, GitHub Packages, git fallback)</summary>

Installs the dependencies of a Node.js project and keeps the installed environment. Same package-lock.json, package.json, Node.js and system as a pipeline before: its node_modules are put back as they were, in seconds, and npm is not run (the install scripts of the project itself are). Something changed: the last environment is put back and npm only installs the difference. A tag only takes the very same installation, never an updated one. On your own runners the environment stays in a folder of the runner (or CORRAL_ENV_STORE, shared by several); on GitHub's machines it goes through the cache of the repository. keep-environment: false, or [fresh install] in the last commit message or the title of the pull request, installs from nothing. When a scope is given (registry-scope: @flipova), the packages of that scope come from GitHub Packages (npm.pkg.github.com) with a token that can read them; if the registry refuses or does not have them (401, 403, 404), the dependencies listed in corral.gitFallback of package.json are installed from their git URL instead (`corral deps git`), with a warning, so a missing package never blocks the pipeline. A package-lock.json behind package.json is brought in step for the run, with a warning.

Needs: for GitHub Packages: a token with read:packages (packages-token; the workflow token is enough when each package grants this repository read access in its settings). For the git fallback: the step access (ci/lib/git-auth) with a token that can read the repositories.

Third-party actions, pinned: `actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 (v6.1.0), on GitHub’s machines only`.

Permissions asked for its job: `packages: read`.

| Input | Meaning |
| --- | --- |
| `keep-environment` | true (default): keep and put back the installed environment; false: install from nothing |
| `sync-lock` | true (default): a lock behind package.json is brought in step for the run; false: it fails |
| `working-directory` | folder holding package.json (default .) |
| `registry-scope` | scope served by GitHub Packages, e.g. @flipova (default: none, npmjs only) |
| `packages-token` | token with read:packages: pass ${{ secrets.CORRAL_PACKAGES_TOKEN }} (default the workflow token) |
| `git-fallback` | true (default): on a registry refusal, install the corral.gitFallback dependencies from git |

</details>

<details>
<summary><code>npm-publish</code> · npm, public package with provenance</summary>

Publishes the package to npmjs as a public package with provenance, through trusted publishing (no token), on the dist-tag of the release channel. Refuses a private package; does nothing when the version is already published.

Needs: a trusted publisher declared on npmjs for this repository and release.yml (npm trust github &lt;package> --repo &lt;org>/&lt;repo> --file release.yml).

Permissions asked for its job: `id-token: write`.

| Input | Meaning |
| --- | --- |
| `tag` | dist-tag (default the release channel) |
| `working-directory` | directory of the package (default .) |

</details>

<details>
<summary><code>npm-publish-private</code> · Private npm publication (npmjs)</summary>

Publishes the package as a PRIVATE (restricted) package on npmjs, without provenance (npm only attests public packages). Refuses to publish if a secret-looking file (.env, key, supabase/.temp) is in the tarball, and does nothing when the version is already published. Authentication: trusted publishing (nothing to store) once the package has a trusted publisher on npmjs, otherwise an automation token passed as `with: token: ${{ secrets.NPM_TOKEN }}`.

Needs: npm >= 11.5.1 for trusted publishing (the model installs it), the registry token as a secret when not using trusted publishing.

| Input | Meaning |
| --- | --- |
| `access` | restricted (default) or public |
| `registry` | registry URL |
| `token` | registry token: pass it as ${{ secrets.NAME }}; empty uses trusted publishing on npmjs |
| `tag` | dist-tag (default: the channel of the tag) |
| `forbid` | regular expression of paths that must never be published (default: .env files, keys, supabase/.temp, .git, node_modules) |

</details>

<details>
<summary><code>npm-update-scoped</code> · Update chosen dependencies, by release channel (pattern)</summary>

Right after the install, brings every dependency whose name matches a regular expression (default ^@flipova/, the libraries of the ecosystem) to the version published for the release channel of the run: a tag -alpha takes the highest of alpha, beta, rc and latest, -beta of beta, rc and latest, -rc of rc and latest, a stable tag only latest; on a branch or a pull request, latest, or the channel said by `branches` (dev=beta). A package can keep a channel or a version of its own with `tags`: @flipova/backend=rc, only for one channel (@flipova/backend:latest=latest), a pattern (@flipova/*:alpha=beta+), a version, or keep. The registry is only asked for the dist-tags: nothing is installed for a package already at its version. No more hand edits of package.json to take a new release. Kept as they are with keep: true (repository variable CORRAL_KEEP_VERSIONS) or [keep versions] in the last commit message or the title of the pull request. Never blocks: on a refusal the lock's versions stay, with a warning. The changes are listed in the step summary.

Needs: the registries of the packages reachable from the install step (for GitHub Packages: the token of node-install, read:packages).

| Input | Meaning |
| --- | --- |
| `pattern` | regular expression on the package names (default ^@flipova/) |
| `channel` | auto (default): the channel of the tag released; alpha, beta, rc, latest: always that one; off: ignored |
| `branches` | channel of a branch, or of a pull request into it: dev=beta feat/*=alpha (default: latest) |
| `tag` | what every package takes: channel (default), rc+, a dist-tag (exactly that one), a version, keep |
| `tags` | rules &lt;package>[:&lt;channel>]=&lt;what>, the last match wins: @flipova/backend=rc @flipova/backend:latest=latest :alpha=beta+ |
| `keep` | true keeps the versions of the lock: pass ${{ vars.CORRAL_KEEP_VERSIONS }} (default false) |
| `working-directory` | folder holding package.json (default .) |

</details>

<details>
<summary><code>protect-js</code> · Code protection (JavaScript obfuscation)</summary>

Makes the built JavaScript hard to read for people and AI tools (javascript-obfuscator: renamed identifiers, encoded strings, flattened control flow), removes the source maps, can ask AI crawlers not to read a site, then runs your own check on the protected build. A deterrent, not a security boundary: code that runs on a user's machine can always be studied; secrets belong on the server.

Needs: a build step that writes the JavaScript (the directory input), and ideally a verify command that runs the protected result.

| Input | Meaning |
| --- | --- |
| `directory` | built JavaScript, protected in place (default dist) |
| `level` | low (default) \| medium \| high |
| `target` | browser (default) \| node |
| `exclude` | regular expression of files to leave as they are |
| `verify` | command proving the protected build works (strongly advised) |
| `ai-crawlers` | block writes a robots.txt for the AI crawlers; keep (default) |
| `version` | javascript-obfuscator version (default 4.1.1) |

</details>

<details>
<summary><code>publish-github-packages</code> · Private npm publication (GitHub Packages)</summary>

Publishes the package to the GitHub Packages npm registry (npm.pkg.github.com) with the workflow token: no secret to create, access follows the repository. The package scope must be the owner of the repository. Same safeguards as npm-publish-private. Consumers need a token with read:packages and a `@owner:registry=https://npm.pkg.github.com` line in their .npmrc. With workspaces: true, publishes each workspace package of a monorepo.

Needs: nothing to store: the delivery job is given `packages: write` because of this sub-workflow.

Permissions asked for its job: `packages: write`.

| Input | Meaning |
| --- | --- |
| `access` | restricted (default) or public |
| `registry` | registry URL |
| `token` | token with packages: write (default: the workflow token) |
| `tag` | dist-tag (default: the channel of the tag) |
| `forbid` | regular expression of paths that must never be published (default: .env files, keys, supabase/.temp, .git, node_modules) |
| `workspaces` | true = a monorepo: every non-private workspace package is published, dependencies first (default: false, the root package) |

</details>

<details>
<summary><code>pypi-publish</code> · PyPI (trusted publishing)</summary>

Builds the distribution and publishes it to PyPI with trusted publishing, no token.

Needs: a trusted publisher declared on PyPI for this repository and release.yml, and kind: python (the toolchain).

Third-party actions, pinned: `[object Object]`.

Permissions asked for its job: `id-token: write`.

| Input | Meaning |
| --- | --- |
| `working-directory` | directory of pyproject.toml (default .) |
| `repository-url` | empty for PyPI, the TestPyPI URL to test |

</details>

<details>
<summary><code>sbom</code> · Software bill of materials (Syft)</summary>

Writes an SPDX inventory of everything the project contains and keeps it as an artifact of the run. Never fails the pipeline.

Needs: nothing beyond the runner.

Third-party actions, pinned: `[object Object]`.

| Input | Meaning |
| --- | --- |
| `format` | spdx-json (default) or cyclonedx-json |

</details>

<details>
<summary><code>secrets</code> · Secret scan (gitleaks)</summary>

Fails when something that looks like a credential is committed, with gitleaks (its rules for provider keys and private keys, and a generic detector that needs a word such as key, token or secret next to a random-looking value: commits, hashes and identifiers are not reported). Prints the file, the line and the rule, never the value (--redact). The gitleaks release archive is checked against the checksums of the release before it runs. The project's rules stay in ci/secrets.yml (globs, one per line): exclude (never scanned), test-data and skip-entropy (the generic detector is off there, provider keys stay on), samples (exact values of documented examples or decoys, settled wherever they appear, whatever the line), mode and baseline; tests and fixtures are test data by default. A line is settled by a gitleaks:allow comment (pragma: allowlist secret still works), a finding by its fingerprint in .gitleaksignore.

Needs: curl, tar and python3 on the runner (ubuntu-latest has them); the release archive of gitleaks is downloaded from GitHub.

Third-party actions, pinned: `gitleaks (MIT), https://github.com/gitleaks/gitleaks`.

| Input | Meaning |
| --- | --- |
| `config` | the settings file (default ci/secrets.yml, read when it exists) |
| `exclude` | regular expression added to exclude (prefer the file) |
| `tolerate` | regular expression added to test-data (prefer the file) |
| `keywords` | ignored (a setting of the former scanner) |
| `baseline` | overrides baseline of the file (default .gitleaks.baseline.json, a gitleaks JSON report of settled findings) |
| `mode` | overrides mode of the file: block (default) or warn |
| `version` | gitleaks version (default 8.30.1) |

</details>

<details>
<summary><code>semgrep</code> · Static analysis (Semgrep)</summary>

Finds insecure code patterns in any common language. Runs from the command line, sends nothing to GitHub code scanning; findings of the chosen severity fail the step and the report is kept as an artifact.

Needs: Python (pipx) on the runner, which ubuntu-latest has.

Third-party actions, pinned: `[object Object]`.

| Input | Meaning |
| --- | --- |
| `config` | Semgrep rule set (default p/default) |
| `severity` | lowest severity that fails the step: INFO, WARNING or ERROR (default ERROR) |
| `exclude` | space-separated paths to skip (default: node_modules dist build coverage) |

</details>

<details>
<summary><code>supabase-db</code> · Supabase database (migrations, lint, pgTAP, types)</summary>

Starts a throw-away local Supabase, applies every migration and the seed, lints the schema, runs the pgTAP tests (supabase/tests) and optionally checks that the committed TypeScript types match the migrations. Nothing is sent to your Supabase project.

Needs: Docker on the runner (ubuntu-latest has it) and a supabase/config.toml.

| Input | Meaning |
| --- | --- |
| `version` | Supabase CLI version (default 3.0.0) |
| `exclude` | containers not to start |
| `cache-images` | true (default) or false: on GitHub-hosted runners, the Docker images of the local Supabase come from the Actions cache |
| `lint` | true (default) or false |
| `lint-level` | warning (default) or error |
| `lint-fail-on` | none, warning or error (default error) |
| `test` | true (default) or false |
| `types` | true or false (default false): types file must match the migrations |
| `types-file` | default supabase/database.types.ts |
| `schemas` | schemas of the generated types, comma-separated (default public) |

</details>

<details>
<summary><code>supabase-deploy</code> · Supabase deployment (migrations and Edge Functions)</summary>

Deploys to a hosted Supabase project: applies the pending migrations (supabase db push) deploys the Edge Functions and publishes the authentication emails of supabase/config.toml. The project is chosen by the GitHub environment of the delivery job, so a prerelease tag reaches staging and a stable tag production, each with its own secrets (SUPABASE_ACCESS_TOKEN, SUPABASE_DB_PASSWORD) and variable (SUPABASE_PROJECT_REF).

Needs: A Supabase access token and the database password as secrets, and the project reference as a variable, in each GitHub environment used by the delivery (see `environments` in ci/ci.yml).

| Input | Meaning |
| --- | --- |
| `project-ref` | project reference: pass it as ${{ vars.SUPABASE_PROJECT_REF }} |
| `access-token` | pass it as ${{ secrets.SUPABASE_ACCESS_TOKEN }} |
| `db-password` | pass it as ${{ secrets.SUPABASE_DB_PASSWORD }} |
| `pooler-url` | optional, for a runner without IPv6: the session pooler URL of the project, passed as ${{ vars.SUPABASE_POOLER_URL }} (its password is ignored); empty, it is asked to Supabase |
| `version` | Supabase CLI version (default 3.0.0) |
| `migrations` | true (default) or false |
| `include-all` | true or false (default false) |
| `functions` | all (default), none, or function names separated by spaces |
| `use-api` | true (default) or false |
| `prune` | true or false (default false) |
| `emails` | true (default) or false: publishes the subjects and templates of the authentication emails of supabase/config.toml |
| `dry-run` | true or false (default false): only lists the migrations |
| `working-directory` | default . |

</details>

<details>
<summary><code>trivy</code> · Vulnerabilities, secrets and misconfigurations (Trivy)</summary>

Scans the repository files (lockfiles, Dockerfiles, Terraform, Kubernetes manifests, committed secrets) with Trivy, run from its container image, no third-party action. Fails on the chosen severities.

Needs: Docker on the runner (ubuntu-latest has it); the vulnerability database is downloaded at each run.

| Input | Meaning |
| --- | --- |
| `severity` | comma-separated (default HIGH,CRITICAL) |
| `scanners` | vuln, secret, misconfig, license (default vuln,secret,misconfig) |
| `ignore-unfixed` | true (default) or false |
| `skip-dirs` | comma-separated directories |

</details>

<details>
<summary><code>vscode-marketplace</code> · VS Code extension: Marketplace and Open VSX</summary>

Packages the extension with vsce and publishes the .vsix to the Visual Studio Marketplace (Trusted Publishing, no token) and to Open VSX (free, for VSCodium, Cursor, Windsurf, Gitpod). A prerelease tag (alpha, beta, rc) is published as a pre-release. A version already published is skipped; a registry not set up (no Trusted Publishing policy, no OVSX_PAT) or refusing skips with a warning instead of failing the release (required: true to make it fail).

Needs: Marketplace: a publisher (https://marketplace.visualstudio.com/manage, free) and a Trusted Publishing policy for this repository and its release workflow (Publisher, Trusted Publishing, Create). Open VSX: an account linked to GitHub, the namespace of the publisher (npx ovsx create-namespace &lt;publisher> -p &lt;token>) and the secret OVSX_PAT. Versions are major.minor.patch only: the Marketplace refuses semver prerelease suffixes.

Permissions asked for its job: `id-token: write`.

| Input | Meaning |
| --- | --- |
| `registries` | marketplace, openvsx (comma separated); empty or none: nothing published, the step passes (a repository variable not set yet) |
| `ovsx-token` | pass it as ${{ secrets.OVSX_PAT }} (Open VSX, https://open-vsx.org/user-settings/tokens) |
| `vsce-token` | optional: a Marketplace personal access token, only where Trusted Publishing is not available (GitLab); pass it as ${{ secrets.VSCE_PAT }} |
| `working-directory` | directory of the extension (default .) |
| `dependencies` | true to package the node_modules dependencies (default false: --no-dependencies) |
| `vsce-version` | @vscode/vsce version (default 4.1.1) |
| `ovsx-version` | ovsx version (default 1.5.0) |
| `required` | true: a registry not set up or refusing fails the release; false (default): a warning and a line in the summary, the release goes on |
| `assets` | true (default): the .vsix and the sources attached to the GitHub release; false: another track does it |

</details>

## Part 2 · The pipeline of corral

|  |  |
| --- | --- |
| Kind | `generic` (declared by the contract) |
| Tracks, in order | `github` → `marketplace` → `source` |
| Steps | 8 active steps |
| Sub-workflows | `secrets`, `docs-site`, `vscode-marketplace` |

### Where it delivers

| Tag | GitHub environment | Deliveries |
| --- | --- | --- |
| `X.Y.Z-alpha.N` | `production` | a command of the project, `vscode-marketplace` |
| `X.Y.Z-beta.N` | `production` | a command of the project, `vscode-marketplace` |
| `X.Y.Z-rc.N` | `production` | a command of the project, `vscode-marketplace` |
| `X.Y.Z` | `production` | a command of the project, `vscode-marketplace` |

### What it reads

| Name | Kind | Used by |
| --- | --- | --- |
| `CORRAL_SOURCE_TOKEN` | secret | deliver · source: deliver |
| `OVSX_PAT` | secret | deliver · marketplace: deliver |
| `CORRAL_SOURCE_MODE` | variable | deliver · source: deliver |
| `CORRAL_SOURCE_REPO` | variable | deliver · source: deliver |
| `CORRAL_VSCODE_REGISTRIES` | variable | deliver · marketplace: deliver |

Secrets and variables are set on the forge (organization, repository or environment), from the vault of Corral. One that is missing reads as an empty text.

### Step by step

#### Track `github` (1 of 3)

1. the GitHub release: tests, the .vsix, the sources and SHA256SUMS attached; nothing to set up

| Step | Runs | Blocks | Repairs itself |
| --- | --- | --- | --- |
| `install` | skipped: no runtime dependency: the extension is plain CommonJS | - | - |
| `codegen` | `node scripts/translate-badges.cjs --check --exclude data/,media/` | yes | `node scripts/translate-badges.cjs --exclude data/,media/` |
| `test` | commands below | yes | - |
| `build` | `npx --yes @vscode/vsce@4.1.1 package --no-dependencies --allow-missing-repository --out "$RUNNER_TEMP/corral.vsix"` | yes | - |
| `secrets` | sub-workflow `secrets` | yes | - |
| `deliver` | commands below | yes | - |
| `docs` | sub-workflow `docs-site` | yes | - |

##### `codegen`

every Markdown file of this public repository opens in a translator (badge at the top); missing badges are written and proposed in a pull request

##### `test`

the plugins are no longer inside the extension: their tests read the library (flipova/corral.plugins)

```sh
git clone -q --depth 1 https://github.com/flipova/corral.plugins.git "$RUNNER_TEMP/corral.plugins" || echo "::warning::corral.plugins not reachable: its tests are skipped"
CORRAL_PLUGINS_DIR="$RUNNER_TEMP/corral.plugins/plugins" node --experimental-test-isolation=none --test test/*.test.cjs
```

##### `deliver`

built here, not by the registry library: the .vsix and the sources attached to the GitHub release, with SHA256SUMS

```sh
a="$RUNNER_TEMP/release-assets"; mkdir -p "$a"
npx --yes @vscode/vsce@4.1.1 package --no-dependencies --allow-missing-repository --out "$a/corral-$RELEASE_VERSION.vsix"
git archive --format=tar.gz --prefix="corral-$RELEASE_VERSION/" -o "$a/corral-$RELEASE_VERSION-source.tar.gz" HEAD
ls -l "$a"
```

##### `docs`

the documentation site, https://flipova.github.io/corral/: website/ (Docusaurus) written again from documentation/ (scripts/build-site.cjs), built on every pull request, published to GitHub Pages on a version

| Input | Value here | Meaning |
| --- | --- | --- |
| `directory` | `website` | site directory (default website) |
| `install` | `npm ci --no-audit --no-fund \|\| npm install --no-audit --no-fund` | install command (default npm ci) |
| `build` | `node ../scripts/build-site.cjs && npm run build` | build command (default npm run build) |
| `output` | `build` | build output, relative to the directory (default build) |
| `node-version` | `22` | Node version (default 22, empty keeps the runner’s) |

#### Track `marketplace` (2 of 3)

2. the registries, after the release: the repository variable CORRAL_VSCODE_REGISTRIES says which ones (marketplace,openvsx) once they are set up (Trusted Publishing policy of the publisher, secret OVSX_PAT); not set: nothing is published and the track passes

| Step | Runs | Blocks | Repairs itself |
| --- | --- | --- | --- |
| `install` | skipped: no runtime dependency: the extension is plain CommonJS | - | - |
| `test` | skipped: tested by the github track | - | - |
| `build` | skipped: packaged again by the deliver step | - | - |
| `deliver` | sub-workflow `vscode-marketplace` | yes | - |

##### `deliver`

| Input | Value here | Meaning |
| --- | --- | --- |
| `registries` | `${{ vars.CORRAL_VSCODE_REGISTRIES }}` | marketplace, openvsx (comma separated); empty or none: nothing published, the step passes (a repository variable not set yet) |
| `assets` | `false` | true (default): the .vsix and the sources attached to the GitHub release; false: another track does it |
| `ovsx-token` | `${{ secrets.OVSX_PAT }}` | pass it as ${{ secrets.OVSX_PAT }} (Open VSX, https://open-vsx.org/user-settings/tokens) |

#### Track `source` (3 of 3)

3. the repository Corral is developed in follows: the files and the version of this release are brought back into its folder corral/ (scripts/align-source.mjs). Variable CORRAL_SOURCE_REPO and secret CORRAL_SOURCE_TOKEN; without them nothing is done and the track passes

| Step | Runs | Blocks | Repairs itself |
| --- | --- | --- | --- |
| `install` | skipped: no runtime dependency: the extension is plain CommonJS | - | - |
| `test` | skipped: tested by the github track | - | - |
| `build` | skipped: nothing to build | - | - |
| `deliver` | `node scripts/align-source.mjs` | yes | - |

##### `deliver`

| Environment | Value |
| --- | --- |
| `CORRAL_SOURCE_REPO` | `${{ vars.CORRAL_SOURCE_REPO }}` |
| `CORRAL_SOURCE_MODE` | `${{ vars.CORRAL_SOURCE_MODE }}` |
| `CORRAL_SOURCE_TOKEN` | `${{ secrets.CORRAL_SOURCE_TOKEN }}` |

## Part 3 · The graph

Every box is a job (one machine), its steps from left to right; an arrow means “waits for”. Dashed: skipped, or reported without stopping the pipeline.

```mermaid
flowchart TB
  start(["push of a tag · pull request · manual run"])
  subgraph integrity["model integrity"]
    direction LR
    integrity___0["release.yml is the one generated from ci/ci.yml"]
  end
  subgraph verify_github["verify · github"]
    direction LR
    verify_github_install_0["<b>install</b><br/>skipped"]
    verify_github_codegen_1["<b>codegen</b><br/>command"]
    verify_github_test_2["<b>test</b><br/>command"]
    verify_github_build_3["<b>build</b><br/>command"]
    verify_github_install_0 --> verify_github_codegen_1 --> verify_github_test_2 --> verify_github_build_3
  end
  subgraph verify_marketplace["verify · marketplace"]
    direction LR
    verify_marketplace_install_0["<b>install</b><br/>skipped"]
    verify_marketplace_test_1["<b>test</b><br/>skipped"]
    verify_marketplace_build_2["<b>build</b><br/>skipped"]
    verify_marketplace_install_0 --> verify_marketplace_test_1 --> verify_marketplace_build_2
  end
  subgraph verify_source["verify · source"]
    direction LR
    verify_source_install_0["<b>install</b><br/>skipped"]
    verify_source_test_1["<b>test</b><br/>skipped"]
    verify_source_build_2["<b>build</b><br/>skipped"]
    verify_source_install_0 --> verify_source_test_1 --> verify_source_build_2
  end
  subgraph security["security"]
    direction LR
    security_secrets_0["<b>secrets</b><br/>secrets"]
  end
  subgraph deliver_github["deliver · github (tag only)"]
    direction LR
    deliver_github_deliver_0["<b>deliver</b><br/>command"]
  end
  subgraph deliver_marketplace["deliver · marketplace (tag only)"]
    direction LR
    deliver_marketplace_deliver_0["<b>deliver</b><br/>vscode-marketplace"]
  end
  subgraph deliver_source["deliver · source (tag only)"]
    direction LR
    deliver_source_deliver_0["<b>deliver</b><br/>command"]
  end
  subgraph docs["documentation site"]
    direction LR
    docs_docs_0["<b>docs</b><br/>docs-site"]
  end
  subgraph pages["publish the documentation (tag only)"]
    direction LR
    pages___0["GitHub Pages"]
  end
  done(["GitHub release"])
  start --> integrity
  integrity --> verify_github
  verify_github --> verify_marketplace
  verify_marketplace --> verify_source
  verify_source --> security
  security --> deliver_github
  deliver_github --> deliver_marketplace
  deliver_marketplace --> deliver_source
  integrity --> docs
  docs --> pages
  deliver_source --> pages
  deliver_source --> done
  classDef verify fill:#e6edff,stroke:#4a63d8,color:#17205c
  class verify_github_codegen_1,verify_github_test_2,verify_github_build_3 verify
  classDef security fill:#fff0dc,stroke:#c77d1a,color:#4d2f05
  class security_secrets_0 security
  classDef deliver fill:#dff5e6,stroke:#2f9a5a,color:#0d3d21
  class deliver_github_deliver_0,deliver_marketplace_deliver_0,deliver_source_deliver_0 deliver
  classDef docs fill:#f1e6ff,stroke:#8453c9,color:#331657
  class docs_docs_0,pages___0 docs
  classDef integrity fill:#eef0f4,stroke:#8a8fa3,color:#1f2333
  class integrity___0 integrity
  classDef skip fill:#f7f7f8,stroke:#b5b8c2,color:#70747f,stroke-dasharray:4 3
  class verify_github_install_0,verify_marketplace_install_0,verify_marketplace_test_1,verify_marketplace_build_2,verify_source_install_0,verify_source_test_1,verify_source_build_2 skip
```

Blue: checks · orange: security · green: deliveries · purple: documentation.
