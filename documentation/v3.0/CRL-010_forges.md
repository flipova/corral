<!-- corral:section:start id="s01" type="intro" title="Les forges" order="1" after="" -->
# Les forges

Corral gère une flotte sur **GitHub** (github.com et GitHub Enterprise Server), **GitLab** (gitlab.com et auto-hébergé, sous-groupes compris), **Gitea** et **Forgejo** (dont Codeberg). La flotte passe par l'**API HTTP** de la forge : aucune CLI de forge n'est nécessaire.
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="Quelle forge" order="2" after="s01" -->
## Quelle forge

| Réglage | Rôle |
|---|---|
| `CORRAL_HOST` | l'hôte (`github.com`, `gitlab.com`, `codeberg.org`, `git.mon-entreprise.fr`…). Vide : l'hôte de l'origine git du dossier de départ, sinon github.com |
| `CORRAL_ORG` | l'organisation, le groupe (ou `groupe/sous-groupe` sur GitLab) ou l'utilisateur. Vide : le propriétaire de l'origine du dossier de départ |
| `CORRAL_FORGE` | `github`, `gitlab`, `gitea` ou `forgejo`, quand l'hôte ne suffit pas |
| réglage VS Code `corral.forgeTypes` | la même chose hôte par hôte (`{ "git.mon-entreprise.fr": "gitlab" }`) |
| `CORRAL_API_URL` | l'adresse de l'API quand elle n'est pas à l'endroit habituel |
| `CORRAL_GIT_PROTOCOL` | `https` (par défaut) ou `ssh` pour cloner |

Sans indication, l'hôte décide : `github` → GitHub, `gitlab` → GitLab, `codeberg` ou `forgejo` → Forgejo, `gitea` → Gitea, tout autre hôte → Gitea (API compatible).
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="Le jeton" order="3" after="s02" -->
## Le jeton

Corral prend le premier trouvé :

1. `CORRAL_TOKEN`, puis la variable propre à la forge (`GITHUB_TOKEN`, `GH_TOKEN`, `GITLAB_TOKEN`, `GL_TOKEN`, `GITEA_TOKEN`, `FORGEJO_TOKEN`), dans l'environnement de VS Code puis dans `corral.env` ;
2. le jeton enregistré dans le stockage secret de VS Code (`corral forge login`, partagé avec les écrans du dépôt) ;
3. sur GitHub seulement, la connexion de GitHub CLI si elle existe (`gh auth token`).

**Se connecter** (accueil, vue Flotte, `corral forge login`) ouvre au choix une saisie masquée, la page de création du jeton de la forge, ou la connexion GitHub CLI.

| Forge | Droits du jeton |
|---|---|
| GitHub | `repo`, `workflow`, `read:org` (jeton classique), ou un jeton fin avec administration, secrets, variables, environnements et contenu du dépôt |
| GitLab | `api` |
| Gitea, Forgejo | lecture et écriture sur les dépôts et l'organisation |

Le jeton sert à l'API. Git, lui, s'authentifie seul : gestionnaire d'identifiants pour https, clé ssh pour ssh. Le jeton n'est jamais écrit dans une URL ni dans un remote.
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="Ce que fait chaque forge" order="4" after="s03" -->
## Ce que fait chaque forge

| Action | GitHub | GitLab | Gitea / Forgejo |
|---|---|---|---|
| Cloner | oui | oui | oui |
| Créer un dépôt (organisation ou utilisateur) | oui | oui (groupe ou espace personnel) | oui |
| Lister les dépôts absents de repos.txt | oui | oui | oui |
| Publier le coffre par environnement | environnements `staging`, `production` | `environment_scope` | niveau dépôt (pas d'environnements) |
| Mises à jour des dépendances proposées | Dependabot | Renovate | Renovate |
| Fichier de pipeline attendu | `.github/workflows/release.yml` | `.gitlab-ci.yml` | `.gitea/`, `.forgejo/` ou `.github/workflows/release.yml` |

Les écrans du dépôt (Source, Pull requests, Tickets, Pipelines, Versions, Sécurité) fonctionnent sur les quatre forges, selon ce que chacune expose. Sur github.com, ils utilisent encore GitHub CLI.
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="En commandes" order="5" after="s04" -->
## En commandes

```
corral forge           # quelle forge, quel espace de noms, connecté en tant que qui
corral forge login     # enregistrer un jeton (saisie masquée)
corral forge logout    # oublier le jeton enregistré
corral repos remote    # les dépôts de la forge absents de repos.txt
corral init app        # créer le dépôt sur la forge, l'ajouter, le cloner
```
<!-- corral:section:end id="s05" -->
