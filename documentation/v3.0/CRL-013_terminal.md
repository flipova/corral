<!-- corral:section:start id="s01" type="intro" title="Terminal et référence des commandes" order="1" after="" -->
# Terminal et référence des commandes

Le même interpréteur `corral` sert dans l'écran **Terminal**, dans le dock en bas de chaque écran (Ctrl+`), dans le profil de terminal VS Code **Corral** (Ctrl+Alt+T), où le préfixe `corral` est facultatif, et **dans n'importe quel terminal de VS Code** (PowerShell, cmd, bash, zsh…) en tapant `corral`.
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="Utilisation" order="2" after="s01" -->
## Utilisation

- **Tab** complète la commande, la sous-commande, le nom de dépôt après `--repo` et l'environnement après `--env`.
- **Flèches haut et bas** parcourent l'historique (200 lignes, conservé entre les sessions).
- **Ctrl+C** annule la commande en cours (les processus git et gh sont arrêtés), **Ctrl+L** efface.
- Un dépôt se désigne toujours par `--repo <nom>`, un environnement par `--env dev|staging|prod`, ou tout autre du coffre (`CORRAL_ENVIRONMENTS`).
- Tout ce qui suit `--` est passé tel quel (`exec`, `vault run`, `script save`).
- Les valeurs du coffre et les clés sensibles de `corral.env` **ne se tapent jamais** dans la commande : elles sont demandées dans une saisie masquée. Une valeur passée en argument pour une clé sensible est ignorée, avec un avertissement, et la valeur est demandée.
- Les commandes qui écrivent demandent confirmation dans VS Code ; les corrections de fichiers ouvrent un aperçu.

### help

| Commande | Rôle | Écran |
|---|---|---|
| `corral help [command]` | Les commandes, ou l’aide de l’une d’elles. | commands |

### status

| Commande | Rôle | Écran |
|---|---|---|
| `corral status` | La flotte : chaque dépôt de repos.txt, cloné ou non, sa branche et son état. | fleet |

### repos

| Commande | Rôle | Écran |
|---|---|---|
| `corral repos list` | Comme `corral status`. | fleet |
| `corral repos bulk <on\|off\|remove\|clone\|fetch\|pull\|check\|folder\|prune\|overwrite> <name>…` | Une action sur plusieurs dépôts à la fois. | fleet |
| `corral repos overwrite [name]… [--with origin\|local] [--default-branch]` | Un côté remplace l’autre, sur les dépôts nommés ou sur chaque clone activé qui diffère : --with origin (la branche locale devient celle d’origin) ou --with local (origin reçoit la branche locale, force-with-lease). Montré d’abord, confirmé une fois, le côté remplacé gardé dans corral-backup/. La branche par défaut d’origin n’est remplacée qu’avec --default-branch. | fleet |
| `corral repos add <name> [--no-clone]` | Ajouter un dépôt à repos.txt, puis le cloner ou importer le dossier local (aperçu d’abord). | fleet |
| `corral repos rm <name>` | Retirer un dépôt de repos.txt (le dossier reste). | fleet |
| `corral repos delete [name \| host/org/name]… [--local \| --remote] [--no-archive]` | Supprimer des dépôts : le dossier (vers la corbeille), le dépôt sur la forge, ou les deux. L’historique est archivé d’abord, et le nom est retapé. Chacun là où il vit : GitHub, GitLab, Gitea, Forgejo, plusieurs à la fois. Sans nom : les cocher. | fleet |
| `corral repos on <name>` | Activer un dépôt. | fleet |
| `corral repos off <name>` | Désactiver un dépôt (gardé en commentaire). | fleet |
| `corral repos up <name>` | Monter un dépôt d’une ligne. | fleet |
| `corral repos down <name>` | Descendre un dépôt d’une ligne. | fleet |
| `corral repos edit` | Ouvrir repos.txt dans l’éditeur. | fleet |
| `corral repos strays` | Clones de l’espace de travail absents de repos.txt. | fleet |
| `corral repos remote [--all]` | Les dépôts de l’espace de noms sur la forge et des autres forges des clones, que repos.txt ne liste pas (--all : archivés compris). | fleet |
| `corral repos pick` | Cocher les dépôts de la forge à ajouter à repos.txt. | fleet |

### branch

| Commande | Rôle | Écran |
|---|---|---|
| `corral branch list --repo <name>` | Les branches d’un dépôt : suivi, position par rapport à la branche par défaut, fusionnées ou non. | branches |
| `corral branch new <name> --repo <name> [--from <base>]` | Créer une branche et l’activer. | branches |
| `corral branch switch <name> --repo <name>` | Activer une branche (une branche seulement sur la forge est récupérée et suivie). | branches |
| `corral branch delete <name> --repo <name>` | Supprimer une branche locale (une branche non fusionnée demande d’abord, avec ce qui serait perdu). | branches |
| `corral branch prune --repo <name>` | Supprimer les branches locales déjà fusionnées dans la branche par défaut. | branches |

### release

| Commande | Rôle | Écran |
|---|---|---|
| `corral release prepare --repo <name>` | Commit, publication, PR, fusion et nettoyage avant une release (confirmation requise). | releases |
| `corral release info --repo <name>` | Dernière version, commits depuis, prochaine version conseillée. | releases |

### docs

| Commande | Rôle | Écran |
|---|---|---|
| `corral docs list --repo <name>` | Les documents d’un dépôt, par version, avec leurs zones restant à remplir. | docs |
| `corral docs new --repo <name> [--template NN\|blank] [--ref PREFIX-NNN] [--title <text>]` | Créer un document depuis un modèle du pack d’assets. | docs |
| `corral docs fields --repo <name> --ref PREFIX-NNN` | Les zones restant à remplir dans un document. | docs |
| `corral docs consolidate --repo <name> [--audience internal\|team\|audit\|public] [--pdf]` | Assembler les documents d’un dépôt dans .corral/out/docs/<dépôt> (md, html à la charte, pdf). | docs |
| `corral docs pack` | Où est le pack d’assets et ce qu’il contient. | docs |
| `corral docs pack create` | Créer un pack d’assets conforme à l’outil (sur la forge ou en local). | docs |

### out

| Commande | Rôle | Écran |
|---|---|---|
| `corral out` | Ce que contient le dossier des sorties (.corral/out). | outputs |

### new-workspace

| Commande | Rôle | Écran |
|---|---|---|
| `corral new-workspace` | Mettre en place un espace de travail de zéro : dossier, forge, organisation, dossier de départ, puis ses dépôts. | home |

### starter

| Commande | Rôle | Écran |
|---|---|---|
| `corral starter publish` | Mettre le dossier de départ sur la forge : dépôt privé, premier commit, envoi (corral.env et le coffre restent ici). | home |

### init-workspace

| Commande | Rôle | Écran |
|---|---|---|
| `corral init-workspace` | Mettre en place un espace de travail depuis l’URL d’un dépôt de départ : le cloner, cloner la flotte, ouvrir l’espace de travail. | home |

### unlock

| Commande | Rôle | Écran |
|---|---|---|
| `corral unlock --repo <name>` | Supprimer un index.lock laissé par un git interrompu (après vérification de son âge et confirmation). | fleet |

### forge

| Commande | Rôle | Écran |
|---|---|---|
| `corral forge` | Quelle forge (GitHub, GitLab, Gitea, Forgejo), quel espace de noms, connecté ou non. | home |
| `corral forge login` | Enregistrer un jeton d’accès pour la forge (saisie masquée), ou se connecter avec GitHub CLI. | home |
| `corral forge logout` | Oublier le jeton enregistré pour la forge. | home |

### clone

| Commande | Rôle | Écran |
|---|---|---|
| `corral clone <name>` | Cloner un dépôt ou rattacher et publier un dossier local existant après vérification. | fleet |

### bootstrap

| Commande | Rôle | Écran |
|---|---|---|
| `corral bootstrap` | Cloner chaque dépôt activé qui manque, et écrire le fichier d’espace de travail VS Code. | fleet |

### fetch

| Commande | Rôle | Écran |
|---|---|---|
| `corral fetch [--repo <name>]` | git fetch --prune --force, partout (un tag déplacé sur la forge remplace le local). | fleet |

### main

| Commande | Rôle | Écran |
|---|---|---|
| `corral main [--repo <name>] [--yes]` | Chaque clone revient sur sa branche par défaut (main), avancé jusqu’à origin ; un clone avec des modifications locales reste tel quel. | fleet |

### pull

| Commande | Rôle | Écran |
|---|---|---|
| `corral pull [--repo <name>]` | git pull --ff-only, partout (jamais de fusion). | fleet |

### exec

| Commande | Rôle | Écran |
|---|---|---|
| `corral exec -- <git arguments>` | Lancer `git <arguments>` dans chaque dépôt cloné (lecture seule : aussitôt ; sinon : confirmation). | fleet |

### init

| Commande | Rôle | Écran |
|---|---|---|
| `corral init <name> [--public]` | Créer un dépôt sur la forge (privé sauf --public), l’ajouter, le cloner, poser les fichiers de base. | fleet |

### setup

| Commande | Rôle | Écran |
|---|---|---|
| `corral setup [--repo <name>]` | La mise en place guidée : espace de travail, clones, puis conformité de chaque dépôt. | guide |

### doctor

| Commande | Rôle | Écran |
|---|---|---|
| `corral doctor` | Conformité de toute la flotte, une ligne par dépôt. | conformity |

### conform

| Commande | Rôle | Écran |
|---|---|---|
| `corral conform --repo <name> [--fix]` | La liste de contrôle d’un dépôt ; --fix propose les fichiers manquants (aperçu d’abord). | conformity |

### env

| Commande | Rôle | Écran |
|---|---|---|
| `corral env` | corral.env : chaque clé, sa valeur (masquée si secrète) et sa provenance. | env |
| `corral env state` | Comme `corral env`. | env |
| `corral env detect` | Écrire dans corral.env ce que rien d’autre ne contient (le propriétaire, d’après le compte de la forge) ; ne remplace jamais une valeur. | env |
| `corral env scan [--repo <name>]` | Chercher dans le code des dépôts clonés les clés qu’il lit (tous langages), avec leur place et si le coffre les a ; puis les clés du coffre trouvées nulle part. | env |
| `corral env clean` | Retirer de corral.env ce qui y est pour rien : clés inutilisées, valeurs que donnent déjà le remote git ou le défaut, valeurs dont la place est un autre fichier (déplacées). Montré d’abord. | env |
| `corral env set <KEY> [value]` | Définir une clé de corral.env (une clé secrète est toujours demandée, masquée). | env |
| `corral env unset <KEY>` | Retirer une clé de corral.env. | env |
| `corral env edit` | Ouvrir corral.env dans l’éditeur. | env |
| `corral env path` | Où sont le dossier de départ, corral.env, le coffre et les clones. | env |

### ai

| Commande | Rôle | Écran |
|---|---|---|
| `corral ai <question>` | Demander à l’assistant (il peut lancer des commandes corral ; celles qui modifient quelque chose sont confirmées). | assistant |

### skill

| Commande | Rôle | Écran |
|---|---|---|
| `corral skill list` | Les skills pour modèles de langage trouvés dans le dossier de départ et les dépôts. | assistant |
| `corral skill new <name> [--repo name] [--place folder] [--description text]` | Écrire un nouveau skill dans le dossier choisi (suggéré : .claude/skills/<nom>/SKILL.md). | assistant |

### deps

| Commande | Rôle | Écran |
|---|---|---|
| `corral deps registry [--repo <name>] [--scope @org]` | Paquets de l’organisation depuis GitHub Packages : les dépendances git deviennent des versions, leurs URL git gardées dans corral.gitFallback (le pipeline y revient au besoin), .npmrc lit NODE_AUTH_TOKEN. | fleet |
| `corral deps git [--repo <name>]` | Les dépendances de corral.gitFallback de retour sur leur URL git. | fleet |
| `corral deps bots [--repo <name>] [--scope @org]` | Un .github/dependabot.yml qui ne s’accumule pas : hebdomadaire, mineures et correctifs groupés, 3 pull requests ouvertes, un délai d’attente, les registres privés. | fleet |
| `corral deps tidy [--repo <name>] [--days 7]` | Les pull requests des bots de mise à jour : les remplacées fermées, celles en échec depuis plus de N jours fermées (la version suivante revient), les branches des fusionnées ou fermées supprimées. | fleet |
| `corral deps publish [--repo <name>] [--scope @org]` | Les champs qui publient une bibliothèque du scope sur GitHub Packages (publishConfig, repository). | fleet |

### ci

| Commande | Rôle | Écran |
|---|---|---|
| `corral ci upgrade [--repo <name>]` | Réécrire ci/ci.yml de version 1 ou 2 en version 3 (pistes) : le changement est montré d’abord ; tous les dépôts clonés sans --repo. | ci |

### plugin

| Commande | Rôle | Écran |
|---|---|---|
| `corral plugin list` | Les plugins : intégrés et du dossier de départ, leur état. | plugins |
| `corral plugin enable <id>` | Activer un plugin (ou approuver ses nouveaux fichiers) : ses permissions sont montrées d’abord. | plugins |
| `corral plugin remove <id>` | Retirer un plugin du dossier de départ (son dossier part dans les sauvegardes). | plugins |
| `corral plugin disable <id>` | Désactiver un plugin. | plugins |
| `corral plugin run <id> <command> [--arg value]` | Lancer une commande d’un plugin. | plugins |
| `corral plugin new <id> [--name text]` | Écrire un nouveau plugin dans plugins/ du dossier de départ. | plugins |
| `corral plugin library` | Récupérer (ou mettre à jour) la bibliothèque de plugins, le dépôt public corral.pluginsRepository (flipova/corral.plugins par défaut), dans le stockage de VS Code. Utilisée quand aucun dossier corral.plugins n’est dans l’espace de travail ni réglé dans corral.pluginsFolder. Les plugins ne sont plus livrés dans l’extension. | plugins |
| `corral plugin publish [--repo <name>] [--only id,id]` | Écrire tous les plugins (intégrés et du dossier de départ) dans le dépôt public des plugins (CORRAL_PLUGINS_REPO, corral.plugins par défaut) : plugins/<id>/, catalog.json avec versions et SHA-256. Créé sur la forge et cloné au besoin ; rien n’est commité. | plugins |
| `corral plugin install <git-url[#plugins/<id>]\|folder>` | Installer un plugin depuis un dépôt Git (un dépôt de plugins : #plugins/<id>, ou choisi dans son catalogue) ou un dossier, dans plugins/ (à commiter). | plugins |

### ecosystem

| Commande | Rôle | Écran |
|---|---|---|
| `corral ecosystem [--fix] [--no-open]` | La carte de l’écosystème depuis repos.deps.txt (un dépôt par ligne, [deps=a, b] [kind=…]) : vérifiée contre repos.txt (mêmes dépôts, dépendances connues, pas de cycle), --fix ajoute les dépôts manquants sans dépendances et met les deux fichiers dans l’ordre de release ; écrit ECOSYSTEM.md (Mermaid, vagues de release) et ecosystem/index.html (carte mentale, chaque dépôt s’ouvre sur sa forge dans un nouvel onglet) et l’ouvre. | fleet |

### theme

| Commande | Rôle | Écran |
|---|---|---|
| `corral theme [auto\|light\|dark]` | Le thème de l’onglet Corral : suivre VS Code, clair ou sombre. | home |

### style

| Commande | Rôle | Écran |
|---|---|---|
| `corral style [organization\|corral]` | Prendre le style de l’organisation (son pack d’assets) ou celui de Corral. | home |

### vault

| Commande | Rôle | Écran |
|---|---|---|
| `corral vault` | Ce que contient le coffre, par portée (noms seulement). | vault |
| `corral vault list` | Comme `corral vault`. | vault |
| `corral vault init` | Créer le coffre (la phrase de passe est demandée deux fois). | vault |
| `corral vault set <KEY> [--env <env>[,<env>…] \| all] [--repo <name> \| --shared] [--plain]` | Définir une clé ; sa valeur est demandée, masquée (jamais sur la ligne de commande). Sans --env, les environnements sont demandés. | vault |
| `corral vault undefined <KEY> --env <env>[,<env>…] [--repo <name> \| --shared] [--off]` | Laisser une clé sans valeur, volontairement, dans un environnement : plus personne ne la demande (--off : de nouveau attendue). | vault |
| `corral vault unset <KEY> [--env <env>[,<env>…]] [--repo <name> \| --shared]` | Retirer une clé (un environnement, plusieurs séparés par des virgules, ou tous). | vault |
| `corral vault get <KEY> [--env <env>] [--repo <name> \| --shared] [--reveal]` | Lire une clé (masquée sauf --reveal). | vault |
| `corral vault resolve [--env <env>] --repo <name>` | Ce que voit un dépôt dans un environnement, et la provenance de chaque valeur. | vault |
| `corral vault import <file> [--env <env>[,<env>…] \| all] [--repo <name> \| --shared] [--keep]` | Importer un fichier .env dans le coffre, dans un ou plusieurs environnements (demandés sans --env). --keep : une valeur déjà là reste. L’écran Coffre permet aussi de choisir clé par clé. | vault |
| `corral vault export [--env <env>] --repo <name>` | Copier dans le presse-papiers les lignes `export CLE=…` d’un dépôt. | vault |
| `corral vault run --env <env> --repo <name> -- <command>` | Lancer une commande dans le dépôt avec son environnement injecté (un terminal VS Code). | vault |
| `corral vault doc --repo <name>` | Écrire l’ENVIRONMENT.md d’un dépôt depuis le coffre (noms seulement). | vault |
| `corral vault publish --repo <name> [--env <env>] [--only KEY,KEY]` | Envoyer les entrées résolues vers la CI de la forge (GitHub, GitLab, Gitea, Forgejo : secrets et variables), après relecture. | vault |
| `corral vault export-file [<file>]` | Exporter tout le coffre dans un fichier protégé par un mot de passe choisi maintenant (pour le transporter sur un autre ordinateur). | vault |
| `corral vault import-file [<file>] [--mode keep\|theirs\|replace]` | Importer un export de coffre (son mot de passe est demandé) : keep (une valeur déjà ici reste, par défaut), theirs (le fichier l’emporte) ou replace. | vault |
| `corral vault backup` | Copier le coffre dans .corral/out/backups/vault. | vault |
| `corral vault rekey` | Changer la phrase de passe. | vault |
| `corral vault lock` | Oublier la phrase de passe gardée pour la session. | vault |
| `corral vault key-status` | D’où viendrait la phrase de passe (CORRAL_VAULT_KEY, ~/.corral/key, une saisie). | vault |
| `corral vault key-set` | Écrire la phrase de passe dans ~/.corral/key (lue aussi par la CLI). | vault |
| `corral vault key-unset` | Supprimer ~/.corral/key. | vault |

### open

| Commande | Rôle | Écran |
|---|---|---|
| `corral open <screen>` | Ouvrir un écran : home, fleet, conformity, env, vault, terminal, scripts, history, source, ci, releases, docs… | home |

### repo

| Commande | Rôle | Écran |
|---|---|---|
| `corral repo <name>` | Faire d’un dépôt le dépôt courant (les écrans du dépôt suivent). | source |

### script

| Commande | Rôle | Écran |
|---|---|---|
| `corral script list` | Les scripts enregistrés. | scripts |
| `corral script save <name> -- <command> ; <command> …` | Enregistrer une suite de commandes corral, séparées par `;`. | scripts |
| `corral script run <name>` | Rejouer un script, étape par étape (chaque étape demande ce qu’elle demande). | scripts |
| `corral script rm <name>` | Supprimer un script. | scripts |

### history

| Commande | Rôle | Écran |
|---|---|---|
| `corral history` | Ce que Corral a fait récemment dans cet espace de travail. | history |

### clear

| Commande | Rôle | Écran |
|---|---|---|
| `corral clear` | Effacer le terminal. | terminal |
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="Référence" order="3" after="s02" -->
## Référence

### help

| Commande | Rôle | Écran |
|---|---|---|
| `corral help [command]` | Les commandes, ou l’aide de l’une d’elles. | commands |

### status

| Commande | Rôle | Écran |
|---|---|---|
| `corral status` | La flotte : chaque dépôt de repos.txt, cloné ou non, sa branche et son état. | fleet |

### repos

| Commande | Rôle | Écran |
|---|---|---|
| `corral repos list` | Comme `corral status`. | fleet |
| `corral repos bulk <on\|off\|remove\|clone\|fetch\|pull\|check\|folder\|prune> <name>…` | Une action sur plusieurs dépôts à la fois. | fleet |
| `corral repos add <name> [--no-clone]` | Ajouter un dépôt à repos.txt, puis le cloner ou importer le dossier local (aperçu d’abord). | fleet |
| `corral repos rm <name>` | Retirer un dépôt de repos.txt (le dossier reste). | fleet |
| `corral repos delete [name \| host/org/name]… [--local \| --remote] [--no-archive]` | Supprimer des dépôts : le dossier (vers la corbeille), le dépôt sur la forge, ou les deux. L’historique est archivé d’abord, et le nom est retapé. Chacun là où il vit : GitHub, GitLab, Gitea, Forgejo, plusieurs à la fois. Sans nom : les cocher. | fleet |
| `corral repos on <name>` | Activer un dépôt. | fleet |
| `corral repos off <name>` | Désactiver un dépôt (gardé en commentaire). | fleet |
| `corral repos up <name>` | Monter un dépôt d’une ligne. | fleet |
| `corral repos down <name>` | Descendre un dépôt d’une ligne. | fleet |
| `corral repos edit` | Ouvrir repos.txt dans l’éditeur. | fleet |
| `corral repos strays` | Clones de l’espace de travail absents de repos.txt. | fleet |
| `corral repos remote [--all]` | Les dépôts de l’espace de noms sur la forge et des autres forges des clones, que repos.txt ne liste pas (--all : archivés compris). | fleet |
| `corral repos pick` | Cocher les dépôts de la forge à ajouter à repos.txt. | fleet |

### branch

| Commande | Rôle | Écran |
|---|---|---|
| `corral branch list --repo <name>` | Les branches d’un dépôt : suivi, position par rapport à la branche par défaut, fusionnées ou non. | branches |
| `corral branch new <name> --repo <name> [--from <base>]` | Créer une branche et l’activer. | branches |
| `corral branch switch <name> --repo <name>` | Activer une branche (une branche seulement sur la forge est récupérée et suivie). | branches |
| `corral branch delete <name> --repo <name>` | Supprimer une branche locale (une branche non fusionnée demande d’abord, avec ce qui serait perdu). | branches |
| `corral branch prune --repo <name>` | Supprimer les branches locales déjà fusionnées dans la branche par défaut. | branches |

### release

| Commande | Rôle | Écran |
|---|---|---|
| `corral release prepare --repo <name>` | Commit, publication, PR, fusion et nettoyage avant une release (confirmation requise). | releases |
| `corral release info --repo <name>` | Dernière version, commits depuis, prochaine version conseillée. | releases |

### docs

| Commande | Rôle | Écran |
|---|---|---|
| `corral docs list --repo <name>` | Les documents d’un dépôt, par version, avec leurs zones restant à remplir. | docs |
| `corral docs new --repo <name> [--template NN\|blank] [--ref PREFIX-NNN] [--title <text>]` | Créer un document depuis un modèle du pack d’assets. | docs |
| `corral docs fields --repo <name> --ref PREFIX-NNN` | Les zones restant à remplir dans un document. | docs |
| `corral docs consolidate --repo <name> [--audience internal\|team\|audit\|public] [--pdf]` | Assembler les documents d’un dépôt dans .corral/out/docs/<dépôt> (md, html à la charte, pdf). | docs |
| `corral docs pack` | Où est le pack d’assets et ce qu’il contient. | docs |
| `corral docs pack create` | Créer un pack d’assets conforme à l’outil (sur la forge ou en local). | docs |

### out

| Commande | Rôle | Écran |
|---|---|---|
| `corral out` | Ce que contient le dossier des sorties (.corral/out). | outputs |

### new-workspace

| Commande | Rôle | Écran |
|---|---|---|
| `corral new-workspace` | Mettre en place un espace de travail de zéro : dossier, forge, organisation, dossier de départ, puis ses dépôts. | home |

### starter

| Commande | Rôle | Écran |
|---|---|---|
| `corral starter publish` | Mettre le dossier de départ sur la forge : dépôt privé, premier commit, envoi (corral.env et le coffre restent ici). | home |

### init-workspace

| Commande | Rôle | Écran |
|---|---|---|
| `corral init-workspace` | Mettre en place un espace de travail depuis l’URL d’un dépôt de départ : le cloner, cloner la flotte, ouvrir l’espace de travail. | home |

### unlock

| Commande | Rôle | Écran |
|---|---|---|
| `corral unlock --repo <name>` | Supprimer un index.lock laissé par un git interrompu (après vérification de son âge et confirmation). | fleet |

### forge

| Commande | Rôle | Écran |
|---|---|---|
| `corral forge` | Quelle forge (GitHub, GitLab, Gitea, Forgejo), quel espace de noms, connecté ou non. | home |
| `corral forge login` | Enregistrer un jeton d’accès pour la forge (saisie masquée), ou se connecter avec GitHub CLI. | home |
| `corral forge logout` | Oublier le jeton enregistré pour la forge. | home |

### clone

| Commande | Rôle | Écran |
|---|---|---|
| `corral clone <name>` | Cloner un dépôt ou rattacher et publier un dossier local existant après vérification. | fleet |

### bootstrap

| Commande | Rôle | Écran |
|---|---|---|
| `corral bootstrap` | Cloner chaque dépôt activé qui manque, et écrire le fichier d’espace de travail VS Code. | fleet |

### fetch

| Commande | Rôle | Écran |
|---|---|---|
| `corral fetch [--repo <name>]` | git fetch --prune --force, partout (un tag déplacé sur la forge remplace le local). | fleet |

### main

| Commande | Rôle | Écran |
|---|---|---|
| `corral main [--repo <name>] [--yes]` | Chaque clone revient sur sa branche par défaut (main), avancé jusqu’à origin ; un clone avec des modifications locales reste tel quel. | fleet |

### pull

| Commande | Rôle | Écran |
|---|---|---|
| `corral pull [--repo <name>]` | git pull --ff-only, partout (jamais de fusion). | fleet |

### exec

| Commande | Rôle | Écran |
|---|---|---|
| `corral exec -- <git arguments>` | Lancer `git <arguments>` dans chaque dépôt cloné (lecture seule : aussitôt ; sinon : confirmation). | fleet |

### init

| Commande | Rôle | Écran |
|---|---|---|
| `corral init <name> [--public]` | Créer un dépôt sur la forge (privé sauf --public), l’ajouter, le cloner, poser les fichiers de base. | fleet |

### setup

| Commande | Rôle | Écran |
|---|---|---|
| `corral setup [--repo <name>]` | La mise en place guidée : espace de travail, clones, puis conformité de chaque dépôt. | guide |

### doctor

| Commande | Rôle | Écran |
|---|---|---|
| `corral doctor` | Conformité de toute la flotte, une ligne par dépôt. | conformity |

### conform

| Commande | Rôle | Écran |
|---|---|---|
| `corral conform --repo <name> [--fix]` | La liste de contrôle d’un dépôt ; --fix propose les fichiers manquants (aperçu d’abord). | conformity |

### env

| Commande | Rôle | Écran |
|---|---|---|
| `corral env` | corral.env : chaque clé, sa valeur (masquée si secrète) et sa provenance. | env |
| `corral env state` | Comme `corral env`. | env |
| `corral env detect` | Écrire dans corral.env ce que rien d’autre ne contient (le propriétaire, d’après le compte de la forge) ; ne remplace jamais une valeur. | env |
| `corral env scan [--repo <name>]` | Chercher dans le code des dépôts clonés les clés qu’il lit (tous langages), avec leur place et si le coffre les a ; puis les clés du coffre trouvées nulle part. | env |
| `corral env clean` | Retirer de corral.env ce qui y est pour rien : clés inutilisées, valeurs que donnent déjà le remote git ou le défaut, valeurs dont la place est un autre fichier (déplacées). Montré d’abord. | env |
| `corral env set <KEY> [value]` | Définir une clé de corral.env (une clé secrète est toujours demandée, masquée). | env |
| `corral env unset <KEY>` | Retirer une clé de corral.env. | env |
| `corral env edit` | Ouvrir corral.env dans l’éditeur. | env |
| `corral env path` | Où sont le dossier de départ, corral.env, le coffre et les clones. | env |

### ai

| Commande | Rôle | Écran |
|---|---|---|
| `corral ai <question>` | Demander à l’assistant (il peut lancer des commandes corral ; celles qui modifient quelque chose sont confirmées). | assistant |

### skill

| Commande | Rôle | Écran |
|---|---|---|
| `corral skill list` | Les skills pour modèles de langage trouvés dans le dossier de départ et les dépôts. | assistant |
| `corral skill new <name> [--repo name] [--place folder] [--description text]` | Écrire un nouveau skill dans le dossier choisi (suggéré : .claude/skills/<nom>/SKILL.md). | assistant |

### deps

| Commande | Rôle | Écran |
|---|---|---|
| `corral deps registry [--repo <name>] [--scope @org]` | Paquets de l’organisation depuis GitHub Packages : les dépendances git deviennent des versions, leurs URL git gardées dans corral.gitFallback (le pipeline y revient au besoin), .npmrc lit NODE_AUTH_TOKEN. | fleet |
| `corral deps git [--repo <name>]` | Les dépendances de corral.gitFallback de retour sur leur URL git. | fleet |
| `corral deps bots [--repo <name>] [--scope @org]` | Un .github/dependabot.yml qui ne s’accumule pas : hebdomadaire, mineures et correctifs groupés, 3 pull requests ouvertes, un délai d’attente, les registres privés. | fleet |
| `corral deps tidy [--repo <name>] [--days 7]` | Les pull requests des bots de mise à jour : les remplacées fermées, celles en échec depuis plus de N jours fermées (la version suivante revient), les branches des fusionnées ou fermées supprimées. | fleet |
| `corral deps publish [--repo <name>] [--scope @org]` | Les champs qui publient une bibliothèque du scope sur GitHub Packages (publishConfig, repository). | fleet |

### ci

| Commande | Rôle | Écran |
|---|---|---|
| `corral ci upgrade [--repo <name>]` | Réécrire ci/ci.yml de version 1 ou 2 en version 3 (pistes) : le changement est montré d’abord ; tous les dépôts clonés sans --repo. | ci |

### plugin

| Commande | Rôle | Écran |
|---|---|---|
| `corral plugin list` | Les plugins : intégrés et du dossier de départ, leur état. | plugins |
| `corral plugin enable <id>` | Activer un plugin (ou approuver ses nouveaux fichiers) : ses permissions sont montrées d’abord. | plugins |
| `corral plugin remove <id>` | Retirer un plugin du dossier de départ (son dossier part dans les sauvegardes). | plugins |
| `corral plugin disable <id>` | Désactiver un plugin. | plugins |
| `corral plugin run <id> <command> [--arg value]` | Lancer une commande d’un plugin. | plugins |
| `corral plugin new <id> [--name text]` | Écrire un nouveau plugin dans plugins/ du dossier de départ. | plugins |
| `corral plugin library` | Récupérer (ou mettre à jour) la bibliothèque de plugins, le dépôt public corral.pluginsRepository (flipova/corral.plugins par défaut), dans le stockage de VS Code. Utilisée quand aucun dossier corral.plugins n’est dans l’espace de travail ni réglé dans corral.pluginsFolder. Les plugins ne sont plus livrés dans l’extension. | plugins |
| `corral plugin publish [--repo <name>] [--only id,id]` | Écrire tous les plugins (intégrés et du dossier de départ) dans le dépôt public des plugins (CORRAL_PLUGINS_REPO, corral.plugins par défaut) : plugins/<id>/, catalog.json avec versions et SHA-256. Créé sur la forge et cloné au besoin ; rien n’est commité. | plugins |
| `corral plugin install <git-url[#plugins/<id>]\|folder>` | Installer un plugin depuis un dépôt Git (un dépôt de plugins : #plugins/<id>, ou choisi dans son catalogue) ou un dossier, dans plugins/ (à commiter). | plugins |

### ecosystem

| Commande | Rôle | Écran |
|---|---|---|
| `corral ecosystem [--fix] [--no-open]` | La carte de l’écosystème depuis repos.deps.txt (un dépôt par ligne, [deps=a, b] [kind=…]) : vérifiée contre repos.txt (mêmes dépôts, dépendances connues, pas de cycle), --fix ajoute les dépôts manquants sans dépendances et met les deux fichiers dans l’ordre de release ; écrit ECOSYSTEM.md (Mermaid, vagues de release) et ecosystem/index.html (carte mentale, chaque dépôt s’ouvre sur sa forge dans un nouvel onglet) et l’ouvre. | fleet |

### theme

| Commande | Rôle | Écran |
|---|---|---|
| `corral theme [auto\|light\|dark]` | Le thème de l’onglet Corral : suivre VS Code, clair ou sombre. | home |

### style

| Commande | Rôle | Écran |
|---|---|---|
| `corral style [organization\|corral]` | Prendre le style de l’organisation (son pack d’assets) ou celui de Corral. | home |

### vault

| Commande | Rôle | Écran |
|---|---|---|
| `corral vault` | Ce que contient le coffre, par portée (noms seulement). | vault |
| `corral vault list` | Comme `corral vault`. | vault |
| `corral vault init` | Créer le coffre (la phrase de passe est demandée deux fois). | vault |
| `corral vault set <KEY> [--env dev\|staging\|prod\|all] [--repo <name> \| --shared] [--plain]` | Définir une clé ; sa valeur est demandée, masquée (jamais sur la ligne de commande). | vault |
| `corral vault unset <KEY> [--env <env>] [--repo <name> \| --shared]` | Retirer une clé (un environnement, plusieurs séparés par des virgules, ou tous). | vault |
| `corral vault get <KEY> [--env <env>] [--repo <name> \| --shared] [--reveal]` | Lire une clé (masquée sauf --reveal). | vault |
| `corral vault resolve [--env <env>] --repo <name>` | Ce que voit un dépôt dans un environnement, et la provenance de chaque valeur. | vault |
| `corral vault import <file> [--env <env>] [--repo <name> \| --shared]` | Importer un fichier .env dans le coffre. | vault |
| `corral vault export [--env <env>] --repo <name>` | Copier dans le presse-papiers les lignes `export CLE=…` d’un dépôt. | vault |
| `corral vault run --env <env> --repo <name> -- <command>` | Lancer une commande dans le dépôt avec son environnement injecté (un terminal VS Code). | vault |
| `corral vault doc --repo <name>` | Écrire l’ENVIRONMENT.md d’un dépôt depuis le coffre (noms seulement). | vault |
| `corral vault publish --repo <name> [--env <env>] [--only KEY,KEY]` | Envoyer les entrées résolues vers la CI de la forge (GitHub, GitLab, Gitea, Forgejo : secrets et variables), après relecture. | vault |
| `corral vault export-file [<file>]` | Exporter tout le coffre dans un fichier protégé par un mot de passe choisi maintenant (pour le transporter sur un autre ordinateur). | vault |
| `corral vault import-file [<file>] [--mode keep\|theirs\|replace]` | Importer un export de coffre (son mot de passe est demandé) : keep (une valeur déjà ici reste, par défaut), theirs (le fichier l’emporte) ou replace. | vault |
| `corral vault backup` | Copier le coffre dans .corral/out/backups/vault. | vault |
| `corral vault rekey` | Changer la phrase de passe. | vault |
| `corral vault lock` | Oublier la phrase de passe gardée pour la session. | vault |
| `corral vault key-status` | D’où viendrait la phrase de passe (CORRAL_VAULT_KEY, ~/.corral/key, une saisie). | vault |
| `corral vault key-set` | Écrire la phrase de passe dans ~/.corral/key (lue aussi par la CLI). | vault |
| `corral vault key-unset` | Supprimer ~/.corral/key. | vault |

### open

| Commande | Rôle | Écran |
|---|---|---|
| `corral open <screen>` | Ouvrir un écran : home, fleet, conformity, env, vault, terminal, scripts, history, source, ci, releases, docs… | home |

### repo

| Commande | Rôle | Écran |
|---|---|---|
| `corral repo <name>` | Faire d’un dépôt le dépôt courant (les écrans du dépôt suivent). | source |

### script

| Commande | Rôle | Écran |
|---|---|---|
| `corral script list` | Les scripts enregistrés. | scripts |
| `corral script save <name> -- <command> ; <command> …` | Enregistrer une suite de commandes corral, séparées par `;`. | scripts |
| `corral script run <name>` | Rejouer un script, étape par étape (chaque étape demande ce qu’elle demande). | scripts |
| `corral script rm <name>` | Supprimer un script. | scripts |

### history

| Commande | Rôle | Écran |
|---|---|---|
| `corral history` | Ce que Corral a fait récemment dans cet espace de travail. | history |

### clear

| Commande | Rôle | Écran |
|---|---|---|
| `corral clear` | Effacer le terminal. | terminal |
<!-- corral:section:end id="s03" -->
