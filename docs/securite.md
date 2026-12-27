[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fsecurite.md)

# Security principles

1. **A secret value exists in two places only**: in `corral.vault`, encrypted, and in the memory of the session while it is used. Corral never writes it in clear in `corral.env` without an explicit input, nor in the VS Code settings, the logs, the terminal history or the scripts.
2. **Hidden input only**: `vault set`, `env set` of a sensitive key and the buttons of the screens open a hidden input. A value given as an argument is ignored.
3. **Brief display**: a value shown in the Vault screen is hidden again after 20 seconds; the inventory shows names only.
4. **Automatic locking**: the passphrase stays in memory for at most `corral.vault.lockMinutes` minutes.
5. **Standard encryption**: authenticated AES-256-GCM, key derived by scrypt, random salt and vector on each write.
6. **Safe writes**: files written to a temporary file then renamed, mode 600 for the vault and `~/.corral/key`, ten backups of the vault.
7. **Explicit publishing**: publishing to the forge goes through its API over HTTPS, after review and confirmation; on GitHub, each secret is encrypted with the public key of the repository before sending.
8. **Nothing irreversible in silence**: confirmation before deleting, removing, creating remotely or writing a file; no automatic commit or push.
9. **Controlled processes**: no shell, timeouts, cancellation (Ctrl+C), output read without being interpreted.
10. **Trusted space**: the extension refuses to activate in an untrusted workspace; the webviews have a strict content policy (no external or inline script).
11. **Ignored files**: `corral.env`, `corral.vault` and `.corral/` are added to the `.gitignore` of the starter folder; the pre-commit guard blocks `.env` files and private keys in the repositories.
12. **Forge tokens**: read from the environment, `corral.env` or the secret storage of VS Code (`corral forge login`), never written in a URL, a git remote or a log; `corral forge logout` forgets the saved token.
13. **No blocking**: the operations on a repository are queued (never refused), the writes of `repos.txt`, `corral.env` and `corral.vault` take a file lock shared with the CLI (taken back when stale or when its process is gone), and git refusals for `index.lock` are retried.
14. **Phone**: a phone enters with a code used once and an answer given on the computer, over https only; it holds the workspace only if it was installed there, with a second agreement. Synchronized through the forge: private repositories only, never `corral.env` nor the vault. See `docs/telephone.md`.
