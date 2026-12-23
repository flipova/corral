[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fenvironnement.md)

# corral.env

`corral.env` holds the configuration of the workspace, in the dotenv format (`KEY=value`). It lives in the starter folder, is ignored by git and is shared with the CLI.

## The Environment screen

The 61 known keys are grouped: **Forge**, **Workspace**, **Governance**, **Runners**, **Issue tracking**, **Documentation**, **Audit**, **Assistant**, then the unknown keys under **Other keys**. For each one:

- its **source**: `corral.env`, an environment variable of the process (which wins), the default value, or not set;
- its description and a help link when there is one;
- an input field (saved when leaving the field) or, for a sensitive key (token, password, key), a button that opens a hidden input. The value of a sensitive key is never shown again.

The first save creates the file. Values are quoted when needed and the rest of the file is kept as it is.

## Where to get a key

Next to each key that comes from elsewhere (forge tokens, keys of AI models, settings of connectors, tokens of vault destinations), a **Where to get it** link opens the right page. All these links are in one file, `data/where-to-get.json` of the extension (sections `env`, `ai`, `forge`, `connectors`, `plugins`): keeping it up to date is a single change.

## Created as soon as values are known

A starter folder without `corral.env` gets one as soon as Corral can tell something, with a notice on screen:

| Key | Where it comes from |
|---|---|
| `CORRAL_ORG`, `CORRAL_HOST`, `CORRAL_STARTER_REPO` | the git remote of the starter folder |
| `CORRAL_FORGE` | the host, when it is known (github.com, gitlab.com, codeberg.org, gitea.com) |
| `CORRAL_GIT_PROTOCOL` | `ssh` or `https`, from that same remote |
| `CORRAL_OWNER` | `@` and the account signed in to the forge |
| `CORRAL_LICENSE_HOLDER` | the name in `legal/profile.json` |
| `CORRAL_ASSETS` | the assets pack found |

Never a secret, never a guess: a key nothing allows to know stays absent. Then, **Detect the values** (or `corral env detect`) completes the file with the keys it does not define yet, without ever replacing a value.

## The essential keys

| Key | Role |
|---|---|
| `CORRAL_HOST` | the host of the forge (by default the one of the origin of the starter folder, else github.com) |
| `CORRAL_ORG` | organization, group or user of the repositories of `repos.txt` |
| `CORRAL_GIT_PROTOCOL` | `https` (default) or `ssh` to clone |
| `CORRAL_OWNER` | owner of the code (CODEOWNERS, license) |
| `CORRAL_WORKSPACE` | folder of the clones, relative to the starter folder (default: its parent) |
| `CORRAL_VAULT_KEY` | passphrase of the vault, better set in the environment of the system |

## As commands

```
corral env              # the keys that are set
corral env state        # every key and its source
corral env set CORRAL_ORG flipova
corral env set GITHUB_TOKEN        # sensitive key: the value is asked
corral env unset CORRAL_LICENSE
corral env edit
```
