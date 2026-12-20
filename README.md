# Corral 2.0 for VS Code

Corral runs inside VS Code with Git and no npm runtime dependencies. Install and authenticate GitHub CLI for GitHub operations.

Open the Corral Activity Bar view. **Open full workspace** opens the same controls in an editor tab.

- **Projects** imports existing clones listed in `repos.txt`, lists and creates GitHub repositories, clones repositories, and discovers project configuration files. It initializes a local repository and adds missing starter files, including a CI contract proposed from the project stack.
- **Source** shows changes and diffs, manages work branches, commits selected files, synchronizes by fast-forward, and opens pull requests. Use **Resolve in Source Control** to access VS Code's native conflict tools.
- **CI** lists GitHub runs and self-hosted runners, opens failed-step logs, dispatches workflows, validates historical CI contracts during workflow generation, previews multistage GitHub Actions and GitLab CI files, and runs tasks registered for the selected VS Code workspace folder.
- **Releases** calculates SemVer increments and alpha, beta, RC and stable promotions. It can create and publish GitHub draft releases, recover a missing draft from a tag already on origin, and preview and apply version changes to supported manifests. Review and save the proposed edits in VS Code.
- **Issues**, **Docs**, **Security**, and **Settings** provide issue management, Markdown browsing and audience-filtered Corral document export, Git diagnostics, a local credential scan of tracked files, SecretStorage, and access to Corral settings. Import a legacy vault into SecretStorage by environment, and synchronize selected entries to a GitHub repository or environment after confirmation.

For GitLab, Gitea and Forgejo, Corral uses the repository's `origin` and supports listing issues, pull or merge requests, releases and CI runs where the forge exposes them. It can create issues, open pull or merge requests from a published work branch, and dispatch GitLab pipelines. Store the access token using **Settings → Store forge token**. Use `corral.forgeTypes` for custom hostnames. The settings importer recognizes the legacy workspace path and explicit forge type from `corral.env`. It keeps credentials out of user settings.

Generate a public documentation site from selected Corral document versions with Docusaurus, MkDocs, VitePress, mdBook or Sphinx. Generation preserves project-owned files and reports unresolved links. Use the site engine to build and preview its output.

Create a verified Git bundle of committed repository history from Settings. Restore a bundle from Projects into a new working copy or a bare mirror without a push remote. The local activity view records recent Corral Git actions without storing commit messages, file paths or secret values.

For supported operations, Corral applies the deny rules, minimum roles and GitHub permission ceilings from a repository or workspace `corral.policy.json`. On GitHub, GitLab, Gitea and Forgejo, an operation requiring separate approval can open an issue after confirmation. Other admins approve by posting the exact line displayed in that issue. Retry the same operation from the same workspace to apply it once the threshold is met. Approval issues are visible to readers of the repository.

Forge administration can inspect repository access, edit descriptions, create labels and set collaborator read or write access. GitHub teams and rulesets can also be inspected from Settings.

Default branch protection reads the forge's actual default branch. GitHub adds an active ruleset for that branch without replacing existing rules. An optional GitHub preset adds reviews for release branches and protects release tags. GitLab updates force-push protection in place or creates a new rule. On Gitea and Forgejo, Corral creates a rule only when the branch is unprotected. Repository policy is checked before any write.

Runner management can open provider setup, generate a GitHub registration token, add labels or unregister a GitHub runner, and pause or resume GitLab runners assigned exclusively to the current project. Compatible Actions workflows can use `CORRAL_RUNS_ON` for routing. The workflow generator offers routing explicitly, and existing workflows can keep their runner selections. From **CI → Manage runners**, install the official runner on the extension host. GitHub, GitLab and Gitea provide x64 and arm64 builds for Linux, macOS and Windows. Forgejo provides Linux x64 and arm64 builds. Corral verifies the release checksum and installs the runner in a fresh directory. On Windows, GitHub archive extraction uses Windows PowerShell. Use a project-scoped token from the repository’s runner settings. Forgejo accepts the UUID and token issued by recent servers or opens the registration prompt for older servers. Start the runner from the setup terminal once it is registered.

Runner monitoring is opt-in per workspace and repository. It can switch compatible Actions workflows to a hosted label or temporarily enable GitLab shared runners after two observations without an eligible online runner, and restore the previous routing when a runner recovers. It stops on an unrelated manual routing change and follows repository policy. Linux user services explicitly listed in `corral.localRunnerUnits` can be inspected, started, stopped and restarted after confirmation.

Repository-owned GitHub rulesets support changes to review counts and pull-request-only team exceptions. Team access can be updated for GitHub teams already attached to the repository. Documentation supports existing translation caches and optional branding templates and CSS from a trusted pack. New DeepL translations require confirmation to send missing public text segments and preserve existing cache entries. Selected legacy environment settings can be imported without credentials. A repository's Corral activity can be delivered manually to an HTTPS audit endpoint. Legacy audit imports verify the selected hash chain, keep only the selected repository's records and deduplicate by legacy record hash.

For a first Cloudflare Pages delivery, set `create-project: "true"` for the `ci/lib/cloudflare-pages` step in `ci/ci.yml` and pass an explicit `account-id`. Generate the workflow and its updated library file from CI. The normal deployment path keeps using the existing project by default.

## Build and validate

Run `npm test` and `npm run package` from this directory. Install the resulting VSIX into a separate VS Code profile and verify activation, webview controls, and repository operations on a disposable project before replacing an existing installation.

## Migrating from the legacy CLI

Open an existing repository or import your clones from `repos.txt`. Corral reads the supported legacy project files and can import environment settings, vault entries and audit history. It can generate and apply recognized workflow files and leaves manually edited and unmanaged workflows for review. The CI and manifest services and their templates ship inside the VSIX.

## Install a release

Download the `corral-<version>.vsix` asset from Releases. In VS Code, choose **Extensions: Install from VSIX** from the Command Palette, or run `code --install-extension corral-<version>.vsix`. The source archive and SHA-256 checksums are attached to the same release.

## Build a public release

Run **Corral release** from GitHub Actions on the default branch. The workflow tests the public source tree and produces a VSIX, a source archive and `SHA256SUMS`. The source archive contains only the extension and its release workflow. It can be imported as the first commit in a separate public repository.

In the standalone public repository, run the workflow with **Create a GitHub Release draft** enabled. Review the draft and publish it when ready. The workflow takes the release version from `package.json`.

Corral is distributed under the MIT License. See the included LICENSE file.
