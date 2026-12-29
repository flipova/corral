[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Ftelephone.md)

# Corral on the phone

The same Corral, on a phone. Two ways, which go together:

- **Linked to the computer** (Android, iPhone, any browser): the screens, the plugins and the questions of the Corral that runs on the computer. With the computer off, the phone acts on the forge by itself.
- **On the phone itself** (Android): the repositories, git, the plugins and the terminal are on the phone, which needs no computer, and keeps in step with it.

There is no other service and no account to create. Off by default.

## Link a phone

1. On the computer: Corral, screen **Phone** (or the command *Corral: Phone*). Choose how the phone reaches this computer, then **Turn on**.
2. Scan the QR code with the camera of the phone, or open the address and type the code.
3. VS Code asks whether to allow this phone. Answer there.
4. In the browser of the phone, **Add to Home Screen**. On an iPhone the installed app keeps its own memory: pair it with a code of its own, from **Pair a phone**.

| Way | From where | Computer off | To know |
|---|---|---|---|
| **Tailscale** (recommended) | anywhere | yes | private network, free app on both sides, same account. **Set everything up** does the rest |
| **My domain, through Cloudflare** | anywhere | yes | nothing to install on the phone; a domain managed by Cloudflare. **Set everything up** does the rest. Cloudflare can read what goes through |
| **My own address** | anywhere | yes | an https address that leads to `http://127.0.0.1:7717`; the configuration of Caddy or nginx is written for you. Whoever runs the way can read what goes through |
| **Same Wi-Fi** | at home | no | nothing to install; the browser warns once about the certificate of this computer |

### Set everything up

For Tailscale and for Cloudflare, one button runs the steps one after the other, and goes on by itself when each is done:

| | Tailscale | Cloudflare |
|---|---|---|
| 1 | installs the program, in a terminal (or opens its page) | the same, with `cloudflared` |
| 2 | opens the browser to sign in, or to create the free account | opens the browser to sign in and choose the domain |
| 3 | opens the page that allows HTTPS, the first time: one click | makes the tunnel and its DNS entry; an entry that exists already is never replaced |
| 4 | runs `tailscale serve` on port 8443, and shows the QR code | starts the tunnel, and shows the QR code |

You only answer what these programs ask: the administrator of the computer, your account. Corral sees no password. On the phone, Tailscale needs its app, signed in with the same account; the links are on the screen.

The Cloudflare tunnel starts and stops with Corral. **Turn off** leaves the tunnel and its DNS entry in your account, for the next time; to remove them, use the Cloudflare console. Cloudflare limits what is sent at once (100 MB on the free plan): a very large repository goes better through Tailscale or the Wi-Fi.

Once open, Corral checks that the address leads to it, and says so when it does not.

### Same Wi-Fi: "site unreachable"

As long as no phone has got through, the screen **Phone** says so and lists what to check:

1. **The firewall of the computer.** Windows blocks VS Code by default, and for good once its question has been closed. **Allow** opens this port only, to the local network only (rule *Corral (phone)*), and turns off the rules that block VS Code; Windows asks for the agreement of an administrator. On a computer managed by a company, or with the firewall of an antivirus, it is set there. macOS and Linux: the screen says where.
2. **Another address**, when the computer has several (cable and Wi-Fi, virtual machines).
3. **The network**: the same Wi-Fi, not mobile data, nor a guest network, which keeps devices apart; no VPN.
4. Otherwise **Tailscale**, which does without all this.

VS Code has to be open with the workspace: Corral runs in it. One window at a time serves the phone.

## What the linked phone shows

- **Every screen of Corral**, and the tables and graphs of the plugins. What VS Code would ask (a confirmation, a name, a choice, a folder of the computer) shows on the phone that asked. A file opens on the phone and can be saved, unless it changed on the computer meanwhile.
- **Watch**, also on the computer: the pipelines and the open pull requests of the whole fleet. Run again, cancel, merge (the commit on the screen, or nothing), and the state of the computer. It reads itself again every two minutes while it is open.
- **On a small screen**, the main button stays and the others are behind `⋯`; a long explanation shows three lines, a touch opens it.
- What only has a meaning on the computer (a VS Code terminal, a window, a folder in the file manager) opens there, and the phone says so.

### The terminals of the computer

The *Terminals* plugin (screen **Plugins**, **Enable**) shows the terminals open in VS Code, a tab each: what they write as it comes, a line to type, Ctrl+C, arrows, Tab and Escape while a program runs, a new terminal in a repository.

The first time, VS Code asks on the computer whether this phone may use them: it can then run any command, as you. Do it while you are next to the computer. The agreement ends when the phone is removed, or with **Phones** in the view of the plugin, on the computer.

Corral sees what is written from the moment the plugin is enabled, in a shell VS Code integrates with (PowerShell, bash, zsh, fish). For the rest (`cmd.exe`, a full-screen program, what was there before), **Screen** copies what the terminal shows.

## With the computer off

Only for a phone allowed to: **Allow, computer off as well** when pairing, or the button of the screen **Phone**. It then keeps, encrypted, the forge tokens of the fleet, and talks to the forges itself.

| Works | Waits for the computer | Not available |
|---|---|---|
| Watch, pipelines and their logs, starting a workflow, pull requests, issues, releases (reading), and the plugins that only use the forge (*Runs on the forge*) | git (commit, sync, publish, branches), `corral` commands, scripts, the plugins that use the computer: put in a list, offered when it is back, ticked one by one | the vault, files, settings |

The other screens show the last state known. With a `corral.policy.json`, the phone alone only reads: roles and approvals are checked on the computer. A self-managed Gitea or Forgejo must accept requests from pages (`[cors]` in `app.ini`); GitHub and GitLab do.

## On the phone itself (Android)

The whole workspace is in the files of the phone, and Corral runs there: the program is the extension of the computer, same version, without VS Code.

1. On the computer, screen **Phone**, turned on as above. Then **Install**, there or on the linked phone. The computer asks for your agreement.
2. On the phone, install **Termux** from [F-Droid](https://f-droid.org/packages/com.termux/). The one of the Play Store is another build.
3. Scan the QR code shown with the camera of the phone: the command appears there, with a **Copy** button (it works once, for 20 minutes). Paste it in Termux, Enter. It installs Node.js, git and the GitHub CLI, then Corral, the starter folder, `corral.env` and the vault.
4. Corral opens in the browser: **Add to Home Screen**. Screen **Synchronization**, choose the repositories to copy.

The starter folder of the computer has to be followed by git.

| On the phone | |
|---|---|
| Repositories | clone, commit, branches, merges, publish, delete, as on the computer |
| **Files** | the folders of the workspace: open, edit, create, rename, put aside (`.corral-trash`) |
| **Terminals** | commands and scripts, several at once |
| Plugins, vault, documents, assistant | the same; what calls a program needs it in Termux (`pkg install …`) |
| Runners | list, activity, queue, routing, pipelines. The phone does not host one: the runner of GitHub does not exist for Android |

Repositories are in `~/corral` of Termux. Other apps reach them through the file picker of Android (Termux appears there as a place).

**In Termux**: `corral open`, `start`, `stop`, `status`, `sync`, `log`. Android may close what runs with the screen off: exempt Termux from battery optimization. With the **Termux:Boot** app, Corral starts with the phone.

**On an iPhone or an iPad** this is not possible: iOS lets no app run git or Node.js. The linked phone remains, and the forge without the computer.

## Synchronization

Screen **Synchronization**, button **Synchronize**, or **By itself** every 5, 15 or 60 minutes while Corral is open. What goes from one side to the other: the commits and the branches, the work in progress (changes not committed, new files), `corral.env` and the vault. Nothing is committed on your branches for that, and nothing is published.

| Way | When | What |
|---|---|---|
| **Direct** | the phone reaches the computer (same address as the linked phone) and VS Code is open there | everything |
| **Through the forge** | the two never meet: each leaves its part, the other one takes it later. To turn on on both | repositories only: neither `corral.env` nor the vault |

Through the forge, the work travels in hidden references (`refs/corral/sync/…`): no branch, no pull request, no pipeline. A public repository is refused, since anyone could read them; so is one that holds files that look like secrets and that git does not ignore. **Clean the forge** removes these references.

### When both sides changed

- Different files, or different lines: both are kept, by themselves. A branch only moves forward.
- **The same lines**, a branch with commits on both sides, the same key of `corral.env`, the vault: nothing changes, and the screen asks.

| | Choices |
|---|---|
| Work in progress | keep this device, take the other one, or merge with the conflict marks |
| Branch | merge, or keep both (the other one becomes a branch of its own) |
| `corral.env` | keep, or take, for the keys that differ |
| Vault | one of the two, whole: it is encrypted |

What is replaced is kept: the last 20 states of each repository in `refs/corral/backup/` (`git for-each-ref refs/corral/backup`), the settings and the vault in `.corral/out/backups/sync/`.

**Not synchronized**: files that git ignores (`node_modules`, `.env` of a repository), new files above 20 MB, the content of Git LFS files (git-lfs fetches it from the forge: `pkg install git-lfs`), the folders set for one computer (`CORRAL_WORKSPACE`, `CORRAL_OUT`…). The vault opens with its passphrase, typed on the phone. git 2.38 or later is needed on both sides.

## Security

- A phone enters with a code (10 characters, 5 minutes, 5 tries, once) **and** an answer given in VS Code. It gets a token of its own; the computer keeps its SHA-256 only.
- Nothing is served in plain http outside this computer.
- The terminals of VS Code are closed to a phone until the computer agrees, once per phone.
- A phone cannot let another one in, nor give itself more rights: that is done on the computer.
- A value of the vault shows only on the screen that asked for it. A linked phone never keeps the vault, its passphrase or its values.
- With the computer off, a plugin runs in a worker without network or storage; it only reaches the forge through Corral, for the repositories of the fleet.
- **A phone with its own Corral** holds the whole workspace: repositories, vault (encrypted), forge tokens (encrypted, with a key kept in the files of Termux). The installation needs an agreement on the computer, and the page only answers on the phone itself. Lock the phone.
- **Phone lost**: screen **Phone**, **Remove**: its session ends at once. If it was allowed with the computer off, or had its own Corral, revoke the forge tokens as well, on the forge; with its own Corral, it also holds a copy of the vault, which the former passphrase still opens: replace the secrets themselves if that passphrase can be guessed.
