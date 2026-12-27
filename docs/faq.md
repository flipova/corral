[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Ffaq.md)

# Questions and troubleshooting

## I have nothing: no starter folder, neither here nor on a forge

Home, **Start from scratch** (or `corral new-workspace`). Corral asks for the folder, the forge and the organization, creates the starter folder, and can put it on the forge as a private repository. Details: `docs/demarrage.md`.

## Corral does not find the starter folder

Open the folder that holds `repos.txt`, or its parent, or set `corral.starter`. If it is only on the forge, **I already have a starter repository (URL)** clones it.

## The starter folder is not among the repositories

On purpose: git manages it, but it is the folder of the fleet, not a repository of the fleet. It is at the top of the Repositories screen, and its files are in **Project files**.

## The forge has secrets that Corral does not list

**Vault and forge** lists every key of the repository, of its environments and of Dependabot (*vault-drift* 2.4 and later; before, a key known to the vault but read by no workflow was left out). *Not read by the pipelines* means that no workflow names the key: the code may use it. The column **In the code** gives the file and the line; the cleaning only takes a key found nowhere in the fleet. Many of these copies come from a version of Corral before 3.2.16, which sent the whole vault.

## Publish leaves keys out

They are named by no workflow of the repository, and Publish says so. A key the application reads when it runs goes to its platform (**Hosting platform…**). A key a workflow should read must be named in `ci/ci.yml`; generate the pipeline again, then publish.

## The pipeline says a secret is missing

`ci/CI.md` of the repository lists what its pipeline reads. Put the value in the vault, then `corral vault publish --repo <name> --env <staging|prod> --only <KEY>`. A secret of an environment is not seen by the checks: a key read by both goes at the repository level, which Corral works out by itself.

## git cannot push although Corral is signed in

The token of Corral is for the API of the forge. Git signs in on its own: the credential manager for https, a key for ssh (`CORRAL_GIT_PROTOCOL=ssh`). Try a `git push` in a terminal once, then run the action again.

## A command waits for its turn

Two operations on the same repository run one after the other; an identical request already running is not started again. A lock left by a stopped process is taken back automatically; otherwise `corral unlock`.

## The forge refuses access

Check the token: **Integrations**, or `corral forge`. It comes from the environment, from `corral.env`, from the secret storage of VS Code or from the GitHub CLI.

## The consolidated documentation has no PDF

The PDF goes through Chrome or Edge. When no browser is found, set `CORRAL_CHROME`; the HTML and the Markdown are written in any case.

## The GitHub CLI sign-in fails in PowerShell

PowerShell wants the operator `&` before a path in quotes: `& "C:\Program Files\GitHub CLI\gh.exe" auth login --hostname github.com --web`. Corral starts the GitHub CLI without going through the shell. The GitHub CLI is only one source of token among others.

## The version shown is not the published one

Corral compares the local tags, those of the forge, the manifest and the published versions, in the series of the repository (for example `@org/package@1.2.0`). Follow the solution shown: fetch the tags, align the manifests or fetch the version from the tag. To force a series, write `"tagPrefix"` in `corral.release.json`.

## The tab cannot be detached

The separate window needs VS Code 1.86 or later.

## The public site refuses a document

The site takes only public content without open fields, and files named by a reference (`CRL-001_…`). Fill the fields in the Documents screen.

## Android stops Corral

Turn off the battery optimization for Termux (settings of Android, Apps, Termux, Battery), then `corral open` in Termux. `corral log` gives the reason of a start that failed.

## The phone does not synchronize

**Out of reach**: the computer is asleep, VS Code is closed, or the network that links them (Tailscale, Wi-Fi) is off on one side. Turn on **Through the forge** on both devices to do without. **Public repository**: its work in progress would be readable by everyone, it only goes directly. The screen **Synchronization** gives the reason for each repository.
