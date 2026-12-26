[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fcoffre.md)

# The vault

`corral.vault` keeps the env and the secrets of each repository, encrypted. The file is compatible both ways with the CLI: a value written by one is read by the other.

## Structure

- **Shared scope**: the keys common to the whole fleet.
- **Scope of a repository**: its own keys. For a repository, a key of the repository wins over the same shared key.
- For each key: one value per environment (**dev**, **staging**, **prod**), and a **Secret** or **Plain** flag. A plain value is published as a CI variable, a secret value as a secret (GitHub, Gitea, Forgejo) or a masked variable (GitLab).

## Open

The passphrase is looked for in `CORRAL_VAULT_KEY`, then in `~/.corral/key`, else asked. It stays in memory in the VS Code session; the vault locks again after `corral.vault.lockMinutes` minutes (15 by default) or on **Lock**. **Remember in ~/.corral/key** writes the passphrase in that file (mode 600), **Forget** deletes it.

## The Vault screen

| Action | Effect |
|---|---|
| **Add a key** | name, environment (or all), then hidden value |
| Show | shows the value for 20 seconds, then hides it |
| Copy | copies the value to the clipboard |
| Secret / Plain | changes the flag |
| **Import a .env** | imports the lines of a file into the chosen scope; names that look like secrets are marked Secret |
| **What it sees** | the final resolution for a repository and an environment, with the origin of each key |
| **Run with this env** | opens a VS Code terminal in the clone with these variables injected |
| **Publish to the forge** | sends the chosen entries to the CI of the repository through the API of its forge (see below) |
| **Write ENVIRONMENT.md** | the document of the variables of the repository (names, environments, secret or not, never the values) |
| **Copy the export lines** | the `export KEY=…` lines for a shell |
| Back up, Change the passphrase | dated copy; full re-encryption |

Each write is atomic and keeps the last ten backups in `.corral/out/backups/vault/`.

## Publishing per forge

The forge is the one of the origin of the clone.

| Forge | dev | staging | prod | Secrets |
|---|---|---|---|---|
| GitHub | repository level | by level (below): repository or `staging` environment | by level: repository or `production` environment | encrypted with the public key of the target level (libsodium sealed box) before sending |
| GitLab | `environment_scope` `*` | `staging` | `production` | masked variables; a value GitLab refuses to mask (fewer than 8 characters, spaces) is published unmasked, with a warning |
| Gitea, Forgejo | repository level | by level: `KEY` or `KEY__STAGING` | by level: `KEY` or `KEY__PRODUCTION` | Actions secrets. These forges have no environments: the generated pipeline reads the key of the environment first, then the key alone |

A variable that already exists is updated. Missing GitHub environments are created.

### GitHub: one level per entry, never mixed

Corral reads the workflows and `.github/dependabot.yml` of the repository and puts each entry at its level:

| Level | What goes there | Why |
|---|---|---|
| Repository | a key read by a job without `environment:` (checks, install: `ORG_READ_TOKEN`, `CORRAL_PACKAGES_TOKEN`, `CORRAL_RUNS_ON`), or a value identical in every environment | these jobs do not see environment secrets |
| Environment (`staging`, `production`) | a key read only by the deliveries, or whose value changes from one environment to the other | only the jobs that declare the environment read it |
| Organization | on request, this repository added to the selected repositories | offered only where GitHub allows it: public repository, or paid plan (on a free plan, organization secrets and variables do not reach private repositories) |
| Dependabot | in addition, the secrets named by `.github/dependabot.yml` (private registries) | Dependabot has its own store and does not read Actions secrets |

The list shows the proposed level and its reason; a second question lets you put everything at the level of the repository, the environment or the organization. A key read by the pipeline but missing from the vault is reported (`corral vault set <KEY>`).

### What Publish does not send

On GitHub, a key of the vault that no workflow names is not sent, and Publish says which. A key the application reads when it runs belongs to the platform that runs it (*vault-cloud* plugin), not to the forge.

### Vault and forge: compare and tidy

The **Vault and forge** table (*vault-drift* plugin; Vault screen, next to Publish, or home) has one line per key, on either side. Every key of the repository, of its environments and of Dependabot is there:

| State | What to do |
|---|---|
| missing on the forge | **Publish** |
| not at its level, different value | **Publish**, then delete the other copy |
| not in the vault | **Copy to the vault**: a variable with its value, a secret pasted again |
| not read by the pipelines | look at **In the code**: used there, keep it; found nowhere, it can go |
| read by the pipeline | set on the forge itself (`CORRAL_RUNS_ON`): keep it |
| duplicate, unused environment | the line says which copy is read; the other can go |
| extra on the forge | known neither to the vault nor to a workflow: check, then delete |

**In the code** comes from a search in the clones of the whole fleet, whatever the language: the file and the line that read the key, in this repository or in another one, or its settings, tests or documents. A key is a candidate of the cleaning only when it was found nowhere, every enabled repository being cloned, and the vault keeps its value. The same search, for every key the code reads: `corral env scan`.

**Delete selected candidates** takes only what can go without loss: a secret whose value is not in the vault stays, since a forge never gives a secret back.

### With the GitHub forge plugin

With the **GitHub forge** plugin enabled, the **Publish** button goes through the GitHub CLI (`gh`), with the same levels; without it, Corral publishes through the API. The plugin adds **On GitHub…** (every variable and secret of the repository, at each level, compared with the vault), **Tidy GitHub** (deletes, after your choice, what neither the vault nor the pipeline knows) and the `set` and `delete` commands to change or delete a remote entry.

## Carrying the vault to another computer

**Export to a protected file** (Vault screen, menu ⋯, or `corral vault export-file`) writes the whole vault, every scope, key and value, into one `.corral-vault` file sealed by a **password chosen at that moment** (12 characters or more, asked twice), not by the passphrase of the vault. The seal is the same as the vault's (scrypt, then AES-256-GCM, authenticated): without the password nothing can be read, and a file changed on the way is refused. Outside the seal, the file says only what it is, when it was made and how many keys it holds; names and values are inside. Corral refuses to write it inside a repository, where it could be committed.

**Import a protected file** (same menu, the empty Vault screen of a new computer, or `corral vault import-file`) asks the password of the export, then what to do with a vault that already exists:

| Choice | What happens |
|---|---|
| Merge, keep my values (`--mode keep`, default) | what is missing comes from the file; a value already here stays |
| Merge, take the values of the file (`--mode theirs`) | the file wins where both have a value |
| Replace the vault by the file (`--mode replace`) | the vault becomes the export; the current one is kept in `.corral/out/backups/vault` |

On a computer without a vault, the export becomes its vault, under a passphrase chosen there. Give the password of the export by another way than the file (a call, a password manager), and delete the file once imported.

## As commands

```
corral vault                      # state and inventory (names only)
corral vault init
corral vault set API_KEY --repo flipova.api --env prod
corral vault set SUPABASE_URL --shared --env all --plain
corral vault get API_KEY --repo flipova.api --env prod --reveal
corral vault resolve --repo flipova.api --env staging
corral vault import .env.local --repo flipova.api --env dev
corral vault run --env dev --repo flipova.api -- npm run dev
corral vault publish --repo flipova.api --env prod
corral vault doc --repo flipova.api
corral vault backup | rekey | lock
corral vault key-status | key-set | key-unset
```

## Format (for reference)

JSON envelope `{v:1, alg:"aes-256-gcm", kdf:"scrypt", salt, iv, tag, data}` in base64; key `scrypt(passphrase, salt, 32)` with the default parameters. Content: `{v:2, shared:{KEY:entry}, repos:{repository:{KEY:entry}}}`, entry `{secret, dev?, staging?, prod?, value?}` (`value` applies to every environment).
