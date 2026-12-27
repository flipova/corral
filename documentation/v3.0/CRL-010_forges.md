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
| Supprimer un dépôt | oui (`delete_repo` ou *Administration*) | oui (propriétaire) | oui (propriétaire) |
| Publier le coffre par environnement | environnements `staging`, `production` | `environment_scope` | le nom de l'environnement après la clé : `NPM_TOKEN__STAGING`, `NPM_TOKEN__PRODUCTION` |
| Mises à jour des dépendances proposées | Dependabot | Renovate | Renovate |
| Pipeline généré depuis `ci/ci.yml` | `.github/workflows/release.yml` | `.gitlab-ci.yml` | `.gitea/workflows/release.yml`, `.forgejo/workflows/release.yml` |
| Lancer un workflow, relancer, annuler, lire le journal | oui | oui (un pipeline par projet) | oui ; annuler par l'API existe à partir de Forgejo 16, pas sur Gitea |
| Versions | brouillons | pas de brouillon : une version est publique dès sa création | brouillons |
| Préparer une livraison (pull request, contrôles, fusion, nettoyage) | oui | oui | oui |
| Protéger les branches et les tags de version | rulesets | branches et tags protégés ; approbations obligatoires avec une offre payante | protections de branches et de tags, approbations |
| Runners : installer, enregistrer, retirer | oui | oui | oui ; à partir de Forgejo 15, Corral l'enregistre, rien à copier |
| Routage et surveillance des runners | `CORRAL_RUNS_ON` | runners partagés activés ou non | `CORRAL_RUNS_ON` |

Les écrans du dépôt (Source, Pull requests, Tickets, Pipelines, Versions, Sécurité) fonctionnent sur les quatre forges, GitHub Enterprise Server compris. Sur github.com ils passent par GitHub CLI, ailleurs par l'API avec le jeton de la forge. Ce qu'une forge ne sait pas faire est dit clairement, avec la page où le faire.

**Ce que fait un pipeline sur chaque forge.** Un seul contrat, `ci/ci.yml`, et un pipeline par forge avec les mêmes tâches dans le même ordre.

| | GitHub | GitLab | Gitea / Forgejo |
|---|---|---|---|
| Nouvelle version | *Run workflow* | *New pipeline* avec la variable `release` ; demande `CORRAL_PUSH_TOKEN` (jeton d'accès de projet, `write_repository`) | *Run workflow* ; `CORRAL_PUSH_TOKEN` facultatif |
| Secrets d'un environnement | `environment:` | portée de la variable CI/CD | `NOM__STAGING` lu d'abord, puis `NOM` |
| npm, PyPI | sans jeton | sans jeton | secrets `NPM_TOKEN`, `PYPI_TOKEN` |
| Image de conteneur | `ghcr.io` ; Enterprise : `containers.<hôte>` | registre du projet | registre de la forge |
| Site de documentation | GitHub Pages | GitLab Pages | branche `pages` (servie par Codeberg Pages) |
| Étape réparée par son `fix` | pull request | merge request ; demande `CORRAL_PUSH_TOKEN` | pull request |
| Tag déjà vérifié par sa pull request | contrôles sautés | contrôles relancés | contrôles sautés |
| Runner des tâches | `CORRAL_RUNS_ON`, sinon `ubuntu-latest` | runners du projet (tâches sans étiquette acceptées) | `CORRAL_RUNS_ON`, sinon `ubuntu-latest` (Gitea) ou `docker` (Forgejo) |

Chaque sous-workflow du registre existe sur chaque forge, sauf `codeql` (prendre `semgrep`) et `dependency-review` (prendre `trivy`), qui reposent sur un service de GitHub.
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
