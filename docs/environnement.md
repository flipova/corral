[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fenvironnement.md)

# corral.env

`corral.env` holds what this workspace sets **differently**, in the dotenv format (`KEY=value`). It lives in the starter folder and is ignored by git. Most workspaces need two or three lines, or none.

## One place per setting

| What | Its place |
|---|---|
| organization, host, kind of forge, protocol, name of the starter repository | the git remote of the starter folder (a key of `corral.env` overrides it) |
| provider and model of the assistant | `corral.ai.json` |
| holder of the copyright | `legal/profile.json` |
| roles, types of work, allowed licenses, plugins | `corral.policy.json`, `corral.work.json`, `corral.licenses.json`, `corral.plugins.json` |
| labels of the runners, audit address, language of the documents, periodic fetch | the settings of VS Code (`corral.*`) |
| tokens and keys | the secret storage of VS Code, or the vault |
| everything else of the workspace | `corral.env` |

A value is looked for in this order: the system environment, `corral.env`, the git remote, the default. The list of the keys is `data/env-keys.json` of the extension, the only one: a test refuses a key that no code reads, and a key read that is not listed.

## Clean up

**Clean up** (Environment screen, or `corral env clean`) takes out of `corral.env` what is there for nothing: the keys of the former CLI that nothing reads, the values the git remote or the default already give, and those whose place is elsewhere, written there first. Everything is shown before, the former file is kept in `.corral/out/backups/env`, and the settings in effect stay the same.

## The Environment screen

The keys in use are grouped: **Forge**, **Workspace**, **Governance**, **Documentation**, **Assistant**, then the ones Corral does not know under **Other keys** (a plugin may read them). The retired keys still in the file come first, under **To clean up**. For each one:

- its **source**: `corral.env`, an environment variable of the process (which wins), the git remote, the default value, or not set;
- its description and a help link when there is one;
- an input field (saved when leaving the field) or, for a sensitive key (token, password, key), a button that opens a hidden input. The value of a sensitive key is never shown again.

The first save creates the file. Values are quoted when needed and the rest of the file is kept as it is.

## Where to get a key

Next to each key that comes from elsewhere (forge tokens, keys of AI models, settings of connectors, tokens of vault destinations), a **Where to get it** link opens the right page. All these links are in one file, `data/where-to-get.json` of the extension (sections `env`, `ai`, `forge`, `connectors`, `plugins`): keeping it up to date is a single change.

## What Corral writes in it

A starter folder without `corral.env` gets one once the account of the forge is known, with `CORRAL_OWNER` (`@` and that account). **Detect the values** (or `corral env detect`) adds it to an existing file. Never a secret, never a guess, and no copy of what the git remote says: it is read each time, so it cannot go stale.

## The essential keys

| Key | Role |
|---|---|
| `CORRAL_HOST`, `CORRAL_ORG`, `CORRAL_GIT_PROTOCOL` | the host, the organization and how to clone, only when they differ from the git remote of the starter folder |
| `CORRAL_OWNER` | owner of the code (CODEOWNERS, license) |
| `CORRAL_WORKSPACE` | folder of the clones, relative to the starter folder (default: its parent) |
| `CORRAL_VAULT_KEY` | passphrase of the vault, read from the system environment only |

## Which keys the code reads

`corral env scan` (`--repo <name>` for one repository) searches the code of the clones: every key it reads, with the file and the line, and whether the vault has it when it is open; then the keys of the vault found neither in the code nor in the pipelines. It knows the ways of each language (`process.env.X`, `import.meta.env.X`, `Deno.env.get("X")`, `os.getenv`, `os.Getenv`, `env::var`, `ENV["X"]`, `${X}` in a compose file, `env(X)` in `config.toml`…) and the helpers of a project (`requireEnv("X")`). Nothing is run and nothing is sent: it is a `git grep`, so what git ignores stays out.

A name built while the program runs cannot be found. When its start is written (`` `VITE_${name}` ``), the start is given; otherwise the place is, so that you can look.

## As commands

```
corral env              # the keys that are set
corral env state        # every key and its source
corral env set CORRAL_ORG flipova
corral env set GITHUB_TOKEN        # sensitive key: the value is asked
corral env unset CORRAL_LICENSE
corral env clean             # what is there for nothing, shown first
corral env edit
```
