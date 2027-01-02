[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fnotes-de-version.md)

# Release notes

The versions between two sections below only hold fixes; the [releases on GitHub](https://github.com/flipova/corral/releases) list each one.

## Since 4.3.0

- **The PDF of the documentation cuts nothing any more**: the words of a diagram fit their boxes (they were measured in one font and drawn in another), and a long command no longer makes the whole document print smaller. A diagram keeps the colors of the brand and stays on one page.
- **A graph follows what runs**: a plugin can mark each card (green check, running, waiting, failed) and have its view brought up to date by itself while it is open (`state`, `next`). A graph opened from a form now keeps receiving what the command goes on to show; it stayed on its first look.
- **A key can be left undefined on purpose, per environment** (the dash of its cell, or `corral vault undefined KEY --env prod`): nobody asks for it any more, neither *Vault and forge* nor a release. For plugins: `corral.vault.undefine(entries, { on })`, and `none` in `corral.vault.inventory()`.
- **A key of the vault can be deleted in one environment only**: the bin of its cell. The bin at the end of the line still deletes the whole key. `corral vault unset KEY --env staging,prod` takes several.
- ***Vault and forge* 6.0** takes in *Vault template*: one plugin for the template, the vault and the forge. The release flow (2.3) makes the same reading: it no longer asks for keys that are already there.
- **Publishing a package** (`publish-github-packages`, `npm-publish-private`) uses the token of the delivery even when the `.npmrc` of the project reads `NODE_AUTH_TOKEN`, where the install leaves a read-only one.

## Since 4.2.0

- **The conformity no longer deletes a workflow without asking.** `companions` in `ci/ci.yml` names the workflows that live beside the pipeline (a schedule, a build on demand) and why; they are kept, and one that is missing is said.
- `.gitignore`: `.env.example` stays followed when `.env.*` is added after it. `LICENSE`: the licence of `package.json`, and never a name left to fill.

## 4.2.0

- **The terminals of the computer on the phone** (*Terminals* plugin): one tab per terminal open in VS Code, to read, type and stop. The computer agrees first, once per phone.
- **The documents of a project as pages** (*Project pages* plugin): the Markdown files at its root, a tab each.
- For plugins: the view `pages`, `corral.page(file)`, `corral.terminals` (permission `terminals`), `corral.language`.

## Since 4.1.3

- **The template of the vault decides where each key goes** (`place`, `from`, `repos`, `keep` in `corral.vault-template.json`), for Publish and for *Vault and forge* 5.0, which no longer guesses from the pipelines nor the code. One repository at a time, **Bring to the template** puts its forge in order, **Rebuild everything** starts it again from the vault, and the exceptions are a list. A template that gives no place changes nothing.
- **What was just deleted** on a forge does not come back in the next reading.
- For plugins: `corral.forge.check(repository)`, `corral.forge.apply(repository, { keys, reset })`, `corral.vault.keep`, `corral.vault.expect`, `corral.vault.describe`.
- **For plugins**: an action with `inline: true` and a single list shows as a list in the bar of its table.

## Since 4.1.2

- **Where each key of the vault goes**: one place, decided by who reads it, in the words of each forge. It no longer moves when a value changes, two values for one place are asked instead of overwriting each other, and Publish removes the copies left behind. Your choices are kept in `corral.vault-places.json`. *Vault and forge* 3.0 has one line per key.
- **As many environments as you need**: `CORRAL_ENVIRONMENTS=dev, qa, staging, eu=production-eu, prod` (Vault ▸ ⋮ ▸ Environments…). Every screen, command and plugin of the vault follows the list. Without it, nothing changes.
- **Organization keys** on every forge (the group on GitLab): chosen for a key, for all the repositories that share it. On GitHub, chosen before the paid plan, the key stays at the repository and moves by itself the day the plan allows it.
- **Train a model** in the pipeline (`ci/lib/model-train`, step `train`): on a runner, a server of yours, Google Colab or Kaggle, chosen at each start. The *models* plugin starts the trainings and connects each place in a click. `ci/lib/hf-publish` publishes on Hugging Face.
- **What chooses the machine of a job** (`runs-on`, `if`) is read before its environment: such a key now goes to the repository, where the forge reads it.
- **Back to the flow** returns to the graph, as it was left.
- **`corral` in every terminal of VS Code**, PowerShell included: nothing to install, open a new terminal.
- **Import of a `.env`**: the environments are chosen, for the whole file or key by key; nothing goes into `dev` by default any more, from the screen or the command (`--env staging,prod`, `--keep`). Adding a key takes several environments too.
- **A site in a project of another kind** (Python, Go…): a track installed with `node-install` gets Node.js, and its delivery installs and builds before it publishes. In a gathered pipeline, the clean checkout before the security steps reads the repository with the token of the job, not with the one of the dependencies.
- **The search in the code is asked for** (*Vault and forge* 3.2): one key, the ticked rows or everything, in the repository of the key only. The screen opens without it. For plugins: `corral.code.usage(keys, { repos })`.
- **The views of the plugins show as they load**: the tab opens at once, with what is known, and fills in. For plugins: `corral.show(view)`, and `corral.forge.keys(repository, { maxAge })`, which reads the forge again only when what it knows is older, or after a change from Corral.
- **A question no longer closes when you click elsewhere** (a code to fetch in the browser, a form being filled): Escape or Cancel closes it.
- **Models have versions of their own**: a commit `chore(model): …` no longer calls for a release of the project.
- **GitLab**: a value common to every environment goes to the scope `*`, as announced, and no longer to each one.
- **Publish** no longer offers to put everything in the repository or in the environment: this is what mixed them. The place of a key is chosen for that key.
- **Deleting a repository** without the right: a window gives the `gh auth refresh` command and runs it.

## 4.1.2

- **A denser phone**: the buttons that took several lines are behind one `⋯`, a button alone stays beside its text, long explanations are folded (a touch opens them), menus rise from the bottom, the tables of the plugins are compact cards. A touch beside a menu closes it without pressing what is under it.
- **Order of the queue of the runners** (*CI runners* 1.16): drag a waiting job to have it pass first.
- A table of a plugin can be put in order by hand (`reorder`), with the mouse, a finger or the keyboard.

## 4.1.1

- **The way to the phone, set up in one click**: Tailscale, or a Cloudflare tunnel on your domain; the configuration of Caddy or nginx is written for you; Corral checks that the address leads to it. Tailscale without HTTPS allowed no longer fails without a word: its page opens.
- **Same Wi-Fi**: a phone that does not get through is helped: firewall of Windows opened from the screen **Phone**, choice of the address, `http://` led to `https://`; the address of the real network comes before those of virtual machines.
- **Install on Android**: a QR code opens the command on the phone, with its **Copy** button.

## 4.1.0

- **Corral on the phone itself** (Android, in Termux): one button installs it from the computer, with the workspace in the files of the phone: repositories, git, plugins, files, terminals, without VS Code and without the computer. `docs/telephone.md`.
- **Synchronization** between the phone and the computer, by hand or by itself: branches, work in progress, `corral.env`, vault; directly, or through hidden references of the forge for the private repositories. What both changed waits for a choice, and what is replaced is kept.

## 4.0.0

- **Corral on the phone**: every screen, every plugin and every question on a phone, paired by QR code and allowed in VS Code; with the computer off, the phone acts on the forge by itself and keeps the rest for its return. `docs/telephone.md`.
- **Watch**: the pipelines and the pull requests of the whole fleet on one screen; run again, cancel, merge.
- **Delete repositories**: the folder of this computer, the repository on the forge, or both, on GitHub, GitLab, Gitea and Forgejo. What would be lost is shown, the name is typed again, the history is archived first (`corral repos delete`).
- **`gather: true`** in `ci/ci.yml`: with a few runners of your own, the integrity, the checks and the security steps follow one another in one job, on the same machine, instead of four jobs that each go back to the end of the queue of every repository. Measured on two runners: a pipeline with 178 seconds of work took 639, the rest was the queue (medians of 43).
- **Runners: activity and queue** (*CI runners* 1.13): which repository and which pipeline each runner has, since when, and the jobs that wait for one, in order, with the reason. The log of a runner in a container hangs a sign with the repository and the pipeline of its job. Update the runners once to have it.
- A table of a plugin can be read again by itself while its tab is in view (`every` and `again`).
- A documentation site in several languages opens in the reader's own on the first visit (English when it does not have it); the menu decides afterwards. Adding a language to an existing site now updates it. A site already generated takes the `headTags` line of [`website/docusaurus.config.ts`](https://github.com/flipova/corral/blob/main/website/docusaurus.config.ts) by hand, since that file is yours.
- The tables of the plugins fit the width of the window: texts wrap, and in a narrow window each row becomes a card. *Vault and forge* 2.6 shows everything at a glance.
- `corral env scan`: the keys the code reads, in every language, and where; plugins have the same search (`corral.code.usage`). *Vault and forge* 2.5 uses it to say where a key of the forge serves.
- Corral is a repository of the fleet like the others: the card **Public version of Corral**, the alignment with a `corral/` folder of the starter folder, `corral public` and `corral.publicAlign` are gone. `CORRAL_PUBLIC_REPO` and `CORRAL_PUBLIC_SOURCE` no longer do anything (`corral env clean` takes them out).

## 3.4.1

- **Start from scratch**: a workspace set up without any starter folder, neither on the computer nor on a forge. Folder, forge, organization, starter folder, its private repository, then the repositories of the fleet. `corral new-workspace`, `corral starter publish`, `corral repos pick`.
- The home screen has two more steps: the starter folder on the forge, the repositories listed.
- Publish says which keys of the vault it does not send, because no workflow reads them. A variable read in an `if:` of a workflow is seen, and the optional variables of the pipeline are no longer said to be missing.
- *Vault and forge* 2.4: every key of the forge has a line; `CORRAL_RUNS_ON` is no longer called extra.
- Documentation: settings checklist, questions, release notes; the English pages of the site are in English throughout; the command reference is written from the commands.

## 3.4.0

- GitHub, GitHub Enterprise, GitLab, Gitea and Forgejo at the same level: pipelines, runners, releases, vault, conformity.
- The value of an environment on Gitea and Forgejo: `KEY__STAGING`, `KEY__PRODUCTION`.

## 3.3

- **Hotfix**: an urgent commit straight to the default branch, without force.
- One place per setting: `corral env clean`, organization and host read from the git remote.
- Installed environments kept from one pipeline to the next, packages updated by channel, `ci/CI.md` with the graph of its jobs.
- Public version of Corral aligned both ways.
- `supabase-deploy` reaches the database through the session pooler, without IPv6.

## 3.2

- Work accounts and organization of each forge, with the *work-accounts* and *organization-studio* plugins.
- **On GitHub, Publish sends only the keys the workflows read** (3.2.16). The copies sent before stay on the forge until you delete them: *Vault and forge* shows them.
- Existing local folders adopted without overwriting files.
- Safe preparation of a delivery: branch, pull request, checks, merge, cleanup.
- One form for each `corral.*.json`, every key explained.
- Every manifest follows the version of a release, whatever the language.

## 3.0.0

- The VS Code extension alone, in English and French, light and dark.
- A fleet independent of the forge: GitHub, GitLab, Gitea, Forgejo, through their API.
- Workspace set up from a URL; encrypted vault; conformity; documents; releases; plugins; assistant.
- Simple mode: git of the open folders, without any file of Corral.
