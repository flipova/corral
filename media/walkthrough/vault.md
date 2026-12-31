# The vault

**corral.vault** holds the env and the secrets of each repository, encrypted with AES-256-GCM (key derived with scrypt). The format is the one of the CLI: both read the same file.

- **Shared** scope and **per repository** scope (the repository wins).
- One value per environment: dev, staging, prod.
- Passphrase asked once, kept in memory, locked automatically (setting `corral.vault.lockMinutes`).
- Publishing to the CI secrets and variables of the forge (GitHub, GitLab, Gitea, Forgejo), a generated `ENVIRONMENT.md`, a command run with the env injected.

Values never go through the command line nor the logs.
