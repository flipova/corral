# Corral 3 pour VS Code

Corral pilote une **flotte de dépôts** depuis VS Code : la liste des projets (`repos.txt`), leur clonage et leur mise à jour, leur conformité à une base commune, la configuration de l'espace de travail (`corral.env`), les secrets chiffrés de chaque dépôt (`corral.vault`), puis, dépôt par dépôt, le code source, les pull requests, les tickets, les pipelines, les versions et la documentation.

Documentation : **[flipova.github.io/corral](https://flipova.github.io/corral/)**.

L'extension est autonome : aucune CLI à installer, aucune dépendance npm à l'exécution. Elle lit et écrit les mêmes fichiers que l'ancienne CLI `corral`, qui reste utilisable en parallèle.

## À quoi sert Corral

Une organisation qui grandit finit avec des dizaines de dépôts : une bibliothèque de composants, une API, un backend, des applications, des sites, de la documentation, des outils internes. Chacun a son pipeline copié-collé puis modifié, ses secrets éparpillés entre la forge, des fichiers `.env` et des messages, ses règles de branche plus ou moins appliquées, sa façon de publier une version. Personne n'a la vue d'ensemble, et chaque changement transverse (un nouveau contrôle de sécurité, une variable renommée, une mise à jour de dépendance) devient une tournée de dépôt en dépôt.

Corral donne cette vue d'ensemble, et les moyens d'agir sur toute la flotte depuis un seul endroit : VS Code.

### Ce que ça change, concrètement

| Sans Corral | Avec Corral |
|---|---|
| Cloner les dépôts un par un, retrouver lesquels existent | `repos.txt` décrit la flotte ; un clic la clone, la met à jour et écrit l'espace de travail VS Code |
| Des pipelines qui divergent d'un dépôt à l'autre | un contrat `ci/ci.yml` par dépôt, des briques communes (scan de secrets, Semgrep, CodeQL, audit, déploiements), un pipeline généré et vérifié ; les corrections automatiques (format, audit) arrivent en pull request |
| Des secrets dans des fichiers et des messages | un coffre chiffré par dépôt et par environnement, publié vers la forge au bon niveau (dépôt, environnement, organisation) |
| « Ce dépôt a-t-il un README, une licence, Dependabot, la protection de branche ? » | une matrice de conformité de toute la flotte, avec un aperçu de chaque correction ; les réglages de la forge (règles de branche, alertes, détection de secrets) avec le plugin *forge-settings* |
| Publier dans le bon ordre à la main | la version conseillée d'après les commits, les canaux (latest, rc, beta, alpha), la carte des dépendances de l'écosystème et un flow de release vague par vague (plugin *release-flow*) |
| Des documents dans des outils séparés | des documents versionnés à partir des modèles de l'organisation, exportables, consolidés pour un audit |
| Arriver dans l'équipe et chercher comment tout marche | l'accueil montre les étapes de mise en place et la prochaine action ; une visite guidée reprend le parcours |

### Au quotidien, selon le rôle

- **Responsable technique** : l'état de la flotte d'un coup d'œil (conformité, pipelines, versions en attente), les règles communes appliquées partout, l'ordre de release de l'écosystème.
- **Développeur** : branches, pull requests, tickets, pipelines et versions de chaque dépôt sans quitter l'éditeur ; les secrets du bon environnement injectés pour lancer un service en local.
- **DevOps et sécurité** : un seul endroit pour les contrats CI, les runners, les secrets publiés, les protections de branche et de tag, le scan des identifiants, l'audit des dépendances.
- **Produit et documentation** : des documents tenus à jour avec le code, une documentation consolidée par audience (équipe, client, audit).
- **Nouvel arrivant** : une URL de dépôt de départ suffit ; Corral clone, configure et explique.

### Un exemple

Une organisation type : un design system, quelques bibliothèques partagées, un backend et son API, une application mobile et web, des sites, un portail développeur. `repos.deps.txt` décrit qui dépend de qui ; Corral en tire l'ordre de release par vagues et une carte (gardée dans le dépôt de départ, privée si celui-ci l'est). Chaque dépôt a son contrat CI avec les mêmes briques (scan de secrets gitleaks, Semgrep, audit des dépendances corrigé par pull request, déploiement), le même coffre et les mêmes réglages de forge. Une mise à jour de ces briques se propage à toute la flotte en régénérant les pipelines.

### Extensible

Ce que Corral ne fait pas lui-même, un plugin peut le faire : la [bibliothèque corral.plugins](https://github.com/flipova/corral.plugins) en propose une dizaine (graphe et éditeur de pipeline, runs de la forge et nettoyage en masse, flow de release, réglages de la forge, publication du coffre vers des hébergeurs…), et explique comment écrire et héberger les vôtres.

## En bref

| | |
|---|---|
| **Où** | L'icône Corral dans la barre d'activité ouvre Corral au centre, dans un onglet (Ctrl+Alt+C), détachable dans une fenêtre à part. |
| **Guidé** | L'accueil montre les huit étapes de mise en place et la prochaine action. La visite guidée *Piloter sa flotte avec Corral* reprend le parcours pas à pas. |
| **Au clavier** | Ctrl+K cherche un écran, un dépôt ou une commande. Ctrl+\` ouvre le mini terminal en bas de chaque écran. |
| **En ligne de commande** | Chaque action des écrans existe en commande `corral …`, dans le panneau ou dans un terminal VS Code *Corral* (Ctrl+Alt+T). |

## Prérequis

- VS Code 1.85 ou plus récent, Git.
- Une forge parmi **GitHub** (github.com, Enterprise), **GitLab** (gitlab.com, auto-hébergé), **Gitea** ou **Forgejo** (Codeberg compris), et un jeton d'accès. Corral passe par l'API de la forge : aucune CLI de forge n'est nécessaire. Sur GitHub, une connexion GitHub CLI existante est réutilisée si elle est là. Détails : `docs/forges.md`.

## Captures

| Accueil | Dépôts |
|---|---|
| ![Accueil](https://raw.githubusercontent.com/flipova/corral/main/media/screens/home-light.png) | ![Dépôts](https://raw.githubusercontent.com/flipova/corral/main/media/screens/fleet-light.png) |
| ![Branches](https://raw.githubusercontent.com/flipova/corral/main/media/screens/branches-graph-dark.png) | ![Éditeur de documents](https://raw.githubusercontent.com/flipova/corral/main/media/screens/documents-editor-light.png) |

![Documentation consolidée, audience audit](https://raw.githubusercontent.com/flipova/corral/main/media/screens/consolidated-audit.png)

## Le dossier de départ

**Extension installée seule** : **Mettre en place depuis une URL** (accueil) clone votre dépôt de départ dans le dossier choisi, clone la flotte à côté, écrit le fichier `.code-workspace` et l'ouvre.

```
espace/                  ← les clones se placent ici
├── starter/             ← le dossier de départ
│   ├── repos.txt        ← un dépôt par ligne, « # nom » le désactive
│   ├── corral.env       ← configuration (ignoré par git)
│   └── corral.vault     ← secrets chiffrés (ignoré par git)
├── flipova.app/
└── flipova.api/
```

Corral trouve `repos.txt` dans les dossiers ouverts, leurs sous-dossiers et leurs parents (réglage `corral.starter` pour forcer un chemin, variable `CORRAL_WORKSPACE` pour déplacer les clones). Sans dossier de départ, l'accueil et la vue *Flotte* proposent d'en créer un : `repos.txt` est écrit et les lignes `corral.env`, `corral.vault`, `.corral/` sont ajoutées au `.gitignore`.

## Les écrans

**Démarrer**
- **Accueil** : progression de la mise en place, état de la forge (laquelle, connecté en tant que qui), de `corral.env`, du coffre, des clones et de la conformité, actions rapides.

**Flotte**
- **Dépôts** : chaque ligne de `repos.txt` avec son état (non cloné, branche, modifications, avance, retard, conflit), filtres et recherche. Cloner, fetch, pull (avance rapide seulement), activer, désactiver, réordonner, retirer, ouvrir dans l'espace VS Code ou une nouvelle fenêtre, créer un dépôt sur la forge, lister les dépôts de la forge absents de `repos.txt`, repérer les clones absents de `repos.txt`, écrire le fichier `.code-workspace`. Détails : `docs/flotte.md`.
- **Conformité** : matrice dépôts × contrôles (README, LICENSE, `.env` ignorés et non suivis, ENVIRONMENT.md, Dependabot, CODEOWNERS, contrat CI, pipeline, garde-fou pre-commit, état à jour). Les corrections passent par un aperçu de chaque fichier. Détails : `docs/conformite.md`.

**Configuration**
- **Environnement** : les 61 clés connues de `corral.env`, groupées, avec leur source, leur valeur par défaut et leur aide. Les clés sensibles se saisissent masquées. Détails : `docs/environnement.md`.
- **Coffre** : portée partagée et portée par dépôt, valeurs dev, staging et prod, affichage temporaire, copie, import d'un `.env`, résolution de ce que voit un dépôt, lancement d'une commande avec l'env injecté, publication vers la CI de la forge (secrets et variables GitHub, GitLab, Gitea, Forgejo), `ENVIRONMENT.md`, sauvegarde, changement de phrase de passe. Détails : `docs/coffre.md`.
- **Style** : formulaire qui habille Corral avec les thèmes, couleurs, polices et logos du pack d'assets (références, rien n'est recopié).
- **Fichiers du projet** : ceux du dossier de départ (toute la flotte) et ceux du dépôt courant, vérifiés, créés depuis un modèle.

**Dépôt** (le dépôt courant se choisit en haut de chaque écran ; détails : `docs/depot.md`)
- **Modifications** : état de la branche, fichiers modifiés, commit.
- **Branches** : liste avec suivi, position et actions (activer, publier, comparer, renommer, supprimer, nettoyer), graphe de l'historique.
- **Pull requests**, **Tickets** : listes et création, sur toutes les forges.
- **Pipelines** : exécutions et journaux d'échec, runners, contrat CI et génération du pipeline.
- **Versions** : version actuelle, changements depuis, prochaine version conseillée, brouillons, tags.
- **Documents** : documents issus des modèles du pack d'assets, zones à remplir, schémas, versions, export ; création du pack s'il manque. Détails : `docs/documents.md`.
- **Parcours**, **Sécurité**, **Outils du dépôt**.

**Outils**
- **Assistant** : questions et tâches confiées à un modèle (Anthropic, Gemini, OpenAI, Mistral…) qui agit avec les commandes de Corral, pièces jointes, fichiers du projet, skills des dépôts. Détails : `docs/assistant.md`.
- **Plugins** : ce qui enrichit Corral (bibliothèque [corral.plugins](https://github.com/flipova/corral.plugins)), activé pour toute la flotte et verrouillé par empreinte ; connecteurs vers des outils open source (stockage S3 et WebDAV, messageries, webhooks, BookStack, Outline, Loki). Détails : `docs/plugins.md`.
- **Apparence** : thème clair, sombre ou celui de VS Code ; style de l'organisation (couleurs, nom, symbole et police de son pack d'assets, affinés par `corral/theme.json`) ou celui de Corral.
- **Sorties** : ce que Corral génère dans `.corral/out` (documentation consolidée, rapports, sauvegardes).
- **Terminal** : le mini terminal `corral`, aussi en dock sous chaque écran. Référence : `docs/terminal.md`.
- **Commandes** : le catalogue de toutes les commandes, avec leur écran.
- **Scripts** : des suites de commandes enregistrées et rejouées, plus une bibliothèque de départ. Détails : `docs/scripts.md`.
- **Historique** : ce que Corral a fait dans cet espace de travail (sans messages de commit, chemins ni valeurs).
- **Intégrations** : forges, règles d'accès, sauvegardes, runners, journal d'audit.

## Exécutions simultanées

Une commande lancée deux fois (double clic, panneau et terminal, vue latérale, CLI à côté) ne bloque plus rien : les opérations d'un même dépôt attendent leur tour au lieu d'échouer, une demande identique déjà en cours n'est pas relancée, et `repos.txt`, `corral.env` et `corral.vault` sont protégés par un verrou partagé avec la CLI, repris automatiquement s'il est périmé. Quand git refuse parce qu'un autre git tient `.git/index.lock` (l'extension Git de VS Code rafraîchit souvent), Corral réessaie quelques secondes ; un verrou laissé par un git interrompu se retire avec `corral unlock --repo <nom>`.

## Sécurité

- Les valeurs secrètes ne passent jamais par la ligne de commande, les journaux, l'historique du terminal ni les paramètres VS Code : elles sont demandées dans une saisie masquée.
- Le coffre est chiffré en AES-256-GCM avec une clé dérivée par scrypt. La phrase de passe vient de `CORRAL_VAULT_KEY`, de `~/.corral/key` (mode 600) ou d'une saisie ; elle reste en mémoire et le coffre se reverrouille après `corral.vault.lockMinutes` minutes.
- Chaque écriture du coffre est atomique et garde les dix dernières sauvegardes.
- Rien n'est commité ni poussé sans action explicite. Les corrections de conformité montrent chaque fichier avant écriture.
- Les processus sont lancés sans shell, avec délai et annulation. Les jetons de forge ne sont jamais écrits dans une URL ni dans un remote git.

Voir `docs/securite.md`.

## Commandes VS Code

| Commande | Raccourci |
|---|---|
| Corral : Ouvrir Corral | Ctrl+Alt+C |
| Corral : Ouvrir le terminal Corral | Ctrl+Alt+T |
| Corral : Dépôts de la flotte, Conformité de la flotte, Environnement, Coffre, Catalogue des commandes, Mini terminal dans le panneau | |
| Corral : Cloner les dépôts manquants, Fetch sur tous les dépôts, Pull sur tous les dépôts, Vérifier toute la flotte | |
| Corral : Se connecter à la forge, Déverrouiller le coffre, Verrouiller le coffre, Modifier repos.txt, Modifier corral.env, Ajouter un dépôt à repos.txt | |
| Corral : Documentation, Mise en place guidée, Actualiser, Paramètres | |

## Réglages

| Réglage | Rôle |
|---|---|
| `corral.starter` | Dossier qui contient `repos.txt`. Vide : recherche automatique. |
| `corral.vault.lockMinutes` | Minutes avant reverrouillage du coffre (15 par défaut). |
| `corral.gitPath`, `corral.githubCliPath` | Exécutables Git et GitHub CLI (facultatif). |
| `corral.workspaceRoot` | Dossier supplémentaire de dépôts. |
| `corral.forgeTypes` | Famille d'API d'une forge auto-hébergée dont l'hôte ne suffit pas (github, gitlab, gitea, forgejo). |
| `corral.runnerLabels`, `corral.hostedRunnerLabel`, `corral.localRunnerUnits` | Routage et gestion des runners. |
| `corral.docsAssets`, `corral.docsLanguage` | Habillage et langue source de la documentation. |
| `corral.auditEndpoint` | Point de livraison HTTPS du journal d'audit. |

## Documentation

Les guides sont livrés avec l'extension, dans le dossier `docs/`. La commande **Corral : Documentation** les ouvre dans l'aperçu Markdown.

- `docs/demarrage.md` : Prise en main
- `docs/concepts.md` : Concepts (espace de travail, fichiers de départ et de dépôt, sorties, version publique)
- `docs/plugins.md` : Plugins (système, API, environnements de travail)
- `docs/assistant.md` : Assistant et skills
- `docs/forges.md` : Les forges (GitHub, GitLab, Gitea, Forgejo)
- `docs/flotte.md` : La flotte et repos.txt
- `docs/conformite.md` : Conformité
- `docs/environnement.md` : corral.env
- `docs/coffre.md` : Le coffre
- `docs/terminal.md` : Terminal et référence des commandes
- `docs/scripts.md` : Scripts
- `docs/depot.md` : Écrans du dépôt
- `docs/documents.md` : Documents et pack d'assets
- `docs/migration.md` : Venir de l'ancienne CLI
- `docs/securite.md` : Principes de sécurité

## Construire et valider

Dans ce dossier : `npm test`, puis `npm run package`. Installez le VSIX obtenu dans un profil VS Code séparé et vérifiez l'activation, les écrans et les opérations sur un projet jetable avant de remplacer une installation existante. `npm run font` régénère la police de l'icône de la barre d'état (dépendances à installer à part, voir l'en-tête du script).

## Installer une version

Téléchargez `corral-<version>.vsix` depuis les Releases, puis **Extensions : Installer à partir d'un VSIX** ou `code --install-extension corral-<version>.vsix`. L'archive source et les sommes SHA-256 sont jointes à la même version.

## Publier une version publique

Lancez **Corral release** depuis GitHub Actions sur la branche par défaut. Le workflow teste l'arborescence publique et produit un VSIX, une archive source et `SHA256SUMS`. L'archive ne contient que l'extension et son workflow ; elle peut servir de premier commit d'un dépôt public séparé, où le même workflow crée un brouillon de Release (version lue dans `package.json`).

Corral est distribué sous licence MIT. Voir le fichier LICENSE.
