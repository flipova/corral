# Le coffre

**corral.vault** contient l'env et les secrets de chaque dépôt, chiffrés en AES-256-GCM (clé dérivée par scrypt). Le format est celui de la CLI : les deux lisent le même fichier.

- Portée **partagée** et portée **par dépôt** (le dépôt l'emporte).
- Une valeur par environnement : dev, staging, prod.
- Phrase de passe demandée une fois, gardée en mémoire, verrouillage automatique (réglage `corral.vault.lockMinutes`).
- Publication vers les secrets et variables de CI de la forge (GitHub, GitLab, Gitea, Forgejo), `ENVIRONMENT.md` généré, lancement d'une commande avec l'env injecté.

Les valeurs ne passent jamais par la ligne de commande ni par les journaux.
