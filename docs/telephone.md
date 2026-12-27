[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Ftelephone.md)

# Corral on the phone

The same Corral, on a phone: its screens, its plugins, its questions, for the projects of the computer it runs on. The extension serves the page; there is no other service and no account to create. Off by default.

## Set it up

1. On the computer: Corral, screen **Phone** (or the command *Corral: Phone*). Choose how the phone reaches this computer, then **Turn on**.
2. Scan the QR code with the camera of the phone, or open the address and type the code.
3. VS Code asks whether to allow this phone. Answer there.
4. In the browser of the phone, **Add to Home Screen**. On an iPhone the installed app keeps its own memory: pair it with a code of its own, from **Pair a phone**.

| Way | From where | Computer off | To know |
|---|---|---|---|
| **Tailscale** (recommended) | anywhere | yes | the free app on both, same account, with HTTPS certificates turned on in its console; Corral runs `tailscale serve` on port 8443 |
| **My own address** | anywhere | yes | an https address that leads to `http://127.0.0.1:7717`: Cloudflare Tunnel, a reverse proxy. Whoever runs the tunnel can read what goes through |
| **Same Wi-Fi** | at home | no | nothing to install; the browser warns once about the certificate of this computer |

VS Code has to be open with the workspace: Corral runs in it. One window at a time serves the phone.

## What is there

- **Every screen of Corral**, and the tables and graphs of the plugins. What VS Code would ask (a confirmation, a name, a choice, a folder of the computer) shows on the phone that asked. A file opens on the phone and can be saved, unless it changed on the computer meanwhile.
- **Watch**, also on the computer: the pipelines and the open pull requests of the whole fleet. Run again, cancel, merge (the commit on the screen, or nothing), and the state of the computer. It reads itself again every two minutes while it is open.
- What only has a meaning on the computer (a VS Code terminal, a window, a folder in the file manager) opens there, and the phone says so.

## With the computer off

Only for a phone allowed to: **Allow, computer off as well** when pairing, or the button of the screen **Phone**. It then keeps, encrypted, the forge tokens of the fleet, and talks to the forges itself.

| Works | Waits for the computer | Not available |
|---|---|---|
| Watch, pipelines and their logs, starting a workflow, pull requests, issues, releases (reading), and the plugins that only use the forge (*Runs on the forge*) | git (commit, sync, publish, branches), `corral` commands, scripts, the plugins that use the computer: put in a list, offered when it is back, ticked one by one | the vault, files, settings |

The other screens show the last state known. With a `corral.policy.json`, the phone alone only reads: roles and approvals are checked on the computer. A self-managed Gitea or Forgejo must accept requests from pages (`[cors]` in `app.ini`); GitHub and GitLab do.

## Security

- A phone enters with a code (10 characters, 5 minutes, 5 tries, once) **and** an answer given in VS Code. It gets a token of its own; the computer keeps its SHA-256 only.
- Nothing is served in plain http outside this computer.
- A phone cannot let another one in, nor give itself more rights: that is done on the computer.
- A value of the vault shows only on the screen that asked for it. The vault, its passphrase and its values are never kept on the phone.
- With the computer off, a plugin runs in a worker without network or storage; it only reaches the forge through Corral, for the repositories of the fleet.
- **Phone lost**: screen **Phone**, **Remove**: its session ends at once. If it was allowed with the computer off, revoke the forge token as well, on the forge.
