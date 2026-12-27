<!-- corral:section:start id="s01" type="intro" title="Écrans du dépôt" order="1" after="" -->
# Écrans du dépôt

Ces écrans travaillent sur le **dépôt courant**, choisi dans le sélecteur en haut, depuis l'écran Dépôts ou avec Ctrl+K. Tous suivent la même présentation : barre d'outils, onglets, panneaux de lignes, menus d'actions (⋯).
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="Modifications" order="2" after="s01" -->
## Modifications

La branche courante, son état en une phrase (à jour, modifications locales, commits à publier, mises à jour disponibles, divergente, opération git en cours), ↑ avance et ↓ retard. **Synchroniser** (avance rapide), **Publier**, **Pull request**, **Résoudre** en cas de conflit. Des modifications locales ne bloquent ni la synchronisation, ni la publication, ni le changement de branche : git refuse seulement s'il devait écraser un fichier, et le dit.

En haut, avant la liste des fichiers, la boîte **Sauvegarder et commiter** :

- le **type** (les types de `corral.work.json` : feat, fix, chore…), une **portée** facultative et le message : le titre du commit en découle (`feat(recherche): filtres`). À côté du type, une phrase dit quand l'utiliser : celle de `typeDescriptions` dans `corral.work.json` (un texte, ou `{ "en": …, "fr": … }`), sinon celle de Corral pour les types courants (feat, fix, docs, refactor, test, chore, ci, perf, build, style, revert) ;
- **Sauvegarder** : `git add` des fichiers cochés (ou de tous) ; ils sont marqués « sauvegardé » et vont dans le prochain commit, rien n'est encore commité ;
- **Commiter** : les fichiers cochés et ce qui est sauvegardé ;
- **Commiter et publier** (envoi rapide) : commit puis publication de la branche, en une fois ;
- sur la branche par défaut, la **branche de travail à créer** (proposée depuis le message : `feat/filtres`) : les commits ne vont jamais sur main, sauf un hotfix ;
- le type **hotfix** sert à une correction urgente : **Pousser sur main** fait un seul commit (`hotfix: …`) sur la pointe d'origin et le pousse directement sur la branche par défaut, sans branche de travail ni pull request. Depuis une autre branche, seuls les fichiers cochés sont emportés, et la branche est reprise ensuite.

Un hotfix est confirmé d'abord, jamais forcé, et n'emporte jamais d'autres commits locaux de la branche par défaut. Les identifiants sont cherchés dans ses fichiers avant le commit. Les contrôles d'une pull request ne tournent pas. Quand la branche par défaut est protégée sur la forge, l'envoi ne passe que si le compte est dans la liste de contournement ; sinon la forge refuse, rien n'est publié et les modifications reviennent. Dans `corral.policy.json` il demande le rôle `admin`, et `deny: ["git push"]` l'interdit. Il sort en version corrective.

**Pull request** demande la branche source et la branche de destination. Quand la branche publiée a été supprimée sur la forge après une fusion, Corral propose de **revenir sur la branche par défaut** (avance rapide) et marque la branche locale « à supprimer » ; elle est supprimée quand vous le décidez.

### Opérations forcées

Le menu ⋯ de l'en-tête de Modifications (et celui du bandeau **Départ** de l'écran Dépôts) propose, après un fetch :

| Opération | Effet | Ce qui est gardé |
|---|---|---|
| **Écraser le local par origin** | la branche locale devient exactement celle d'origin (`git reset --hard origin/<branche>`) | le commit actuel dans la branche `corral-backup/<branche>`, les modifications en cours (fichiers non suivis compris) dans une remise : `git stash pop` les rend |
| **Écraser origin par le local** | origin reçoit la branche locale (`git push --force-with-lease`), refusé si quelqu'un a poussé entre-temps ; jamais sur la branche par défaut | la pointe remplacée d'origin dans `corral-backup/origin-<branche>` |

Avant d'agir, Corral montre ce qui part : les commits locaux absents d'origin, ou ceux d'origin qui seront remplacés, et les fichiers modifiés. Pour écraser origin, il faut en plus retaper le nom de la branche.
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="Branches" order="3" after="s02" -->
## Branches

- **Liste** : chaque branche locale avec son suivi (publiée, à jour, ↑/↓, branche publiée supprimée), sa position par rapport à la branche par défaut (+avance / −retard), fusionnée ou non, son dernier commit. Actions : **Activer**, **Publier**, et dans le menu : comparer avec la branche par défaut (commits de chaque côté, fichiers), nouvelle branche depuis ici, pull request, synchroniser, renommer, supprimer, supprimer sur la forge.
- **Nouvelle branche** : type proposé par `corral.work.json` (avec sa description), nom, branche de départ.
- **Nettoyer les branches** : les branches fusionnées, locales (dont celles marquées après une fusion sur la forge) et sur la forge, cochées ; les branches de la forge non fusionnées sont proposées sans être cochées. Seule la branche par défaut reste. Pour plusieurs dépôts : sélection dans Dépôts, **Nettoyer les branches**.
- Une branche non fusionnée n'est supprimée qu'après confirmation montrant les commits qui seraient perdus.
- Les branches **seulement sur la forge** se récupèrent d'un clic.
- **Graphe** : l'historique de toutes les branches (150 derniers commits), en voies colorées, avec branches et tags. Avec le plugin **Opérations sur les branches** : clic droit ou ⋯ sur un commit (activer, nouvelle branche, cherry-pick, annuler, étiqueter), clic sur une branche (activer, fusionner, rebaser, publier, supprimer), et une branche glissée sur une autre la fusionne. Chaque opération est décrite et confirmée ; un conflit l'arrête, rien n'est forcé.

Les écritures passent par les mêmes contrôles de gouvernance (`corral.policy.json`) que le reste de Corral.
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="Pull requests et Tickets" order="4" after="s03" -->
## Pull requests et Tickets

Listes de la forge (GitHub, GitLab, Gitea, Forgejo), ouverture d'une pull request depuis la branche courante, création d'un ticket. Si la forge n'est pas connectée, l'écran le dit et propose de se connecter.
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="Pipelines" order="5" after="s04" -->
## Pipelines

- **Exécutions** : les dernières exécutions avec leur état, le journal de l'étape en échec, lancer un workflow.
- **Runners** : runners auto-hébergés, gestion, surveillance de disponibilité, service local.
- **Contrat et pipeline** : vérification de `ci/ci.yml`, modification, génération des fichiers de pipeline (aperçu avant écriture). `.github/workflows/release.yml` est géré par Corral : ne le modifiez pas à la main.
- **`ci/CI.md`** est écrit avec le pipeline : comment marchent les contrats de Corral, puis ce que fait ce dépôt étape par étape (commandes, entrées, secrets et variables lus, où livre chaque canal), puis le graphe de ses jobs. Il vient du contrat lui-même ; un `CI.md` écrit à la main n'est jamais remplacé.
- **Environnements installés** (`ci/lib/node-install`) : les `node_modules` du pipeline précédent sont remis en quelques secondes si rien n'a changé, sinon npm n'installe que la différence. Sur vos runners ils restent sur le disque ; sur les machines de GitHub ils passent par le cache du dépôt. `[fresh install]` dans le message de commit réinstalle tout.
- **Versions par canal** (`ci/lib/npm-update-scoped`) : un tag `-alpha`, `-beta`, `-rc` ou stable prend les paquets publiés pour son canal ou un canal plus stable. `tags` vise autre chose pour un paquet : `@org/lib=rc` toujours, `@org/lib:latest=latest` pour les versions stables seulement, `@org/*:alpha=beta+` pour toute une portée.
- **Outils** : tâches VS Code du dossier.

### Entraîner un modèle

Un dépôt qui entraîne des modèles le dit une fois, dans la première piste de `ci/ci.yml` (`corral ci add model-train` le propose) :

```yaml
      train:
        use: ci/lib/model-train
        with:
          setup: bash scripts/train-setup.sh        # ce qu'il faut à l'entraînement
          run: mon-outil make "$TRAIN_MODEL"        # entraîne ; TRAIN_MINUTES quand une durée est donnée
          output: runs                              # ce qui revient
          publish: mon-outil publish "$TRAIN_MODEL" # sur le runner, avec HF_TOKEN ; TRAIN_PUBLISH : private ou public
          hf-token: ${{ secrets.HF_TOKEN }}
```

Le pipeline a alors un job à lui, jamais lancé par un tag ni une pull request : **Modèles** (plugin *models*), ou Run workflow avec le nom d'un modèle. Les vérifications passent d'abord. **L'endroit se choisit à chaque lancement :**

| `where` | Ce qui se passe | Il faut |
|---|---|---|
| `runner` | entraîne sur le runner des pipelines, ou celui de `CORRAL_TRAIN_RUNS_ON` (une machine avec une carte graphique) | rien |
| `server` | les fichiers commités partent sur votre machine par SSH ; l'entraînement y continue même si le job s'arrête ; le lancement suivant du même commit le reprend et ramène le modèle | `TRAIN_SSH_HOST`, `TRAIN_SSH_KEY`, `TRAIN_SSH_KNOWN_HOSTS` (`TRAIN_SSH_PORT`) |
| `colab` | une machine de Google Colab, avec l'outil en ligne de commande de Google (`google-colab-cli`), rendue à la fin | `COLAB_CREDENTIALS` |
| `kaggle` | un script privé sur Kaggle, avec sa carte graphique | `KAGGLE_USERNAME`, `KAGGLE_API_TOKEN` |

- *Modèles* connecte chaque endroit en un clic : la page de Google, une clé faite pour le serveur et essayée, le jeton de Kaggle. Le coffre les garde, Publier les envoie.
- **Aucun secret ne quitte le runner.** Les autres machines reçoivent les fichiers commités ; le modèle revient, et le runner le publie.
- Six heures au plus sur les machines de GitHub. `with: { hours: 48 }` pour un job plus long sur un runner à vous.
- `ci/lib/hf-publish` publie un dossier sur Hugging Face à chaque version (un modèle, un jeu de données, un space), avec l'étiquette de la version.
<!-- corral:section:end id="s05" -->

<!-- corral:section:start id="s06" type="section" title="Versions" order="6" after="s05" -->
## Versions

La version actuelle, le nombre de commits depuis et la **prochaine version conseillée** d'après les commits (changement incompatible → majeure, fonctionnalité → mineure, sinon correctif). Un clic sur une proposition (correctif, mineure, majeure, alpha, beta, rc, passage en stable) prépare un **brouillon** avec ce tag. Les changements depuis la dernière version sont groupés par type ; les versions de la forge (publier un brouillon, récupérer depuis un tag) et les tags sont à côté. **Manifestes** met à jour les manifestes (package.json…) pour une version.

**Préparer la livraison.** L'écran Versions peut préparer vos modifications locales en une opération confirmée : branche de travail depuis la branche par défaut à jour, commit des fichiers affichés, recherche d'identifiants, envoi, pull request ouverte ou reprise, attente de ses contrôles (90 secondes au plus). Corral ne fusionne que le commit exact qui a été relu, sans contournement d'administrateur, vérifie qu'il est dans la branche par défaut, supprime la seule branche fusionnée et avance la branche par défaut locale. Aucune version ni aucun tag n'est créé : la version se choisit ensuite. Si des contrôles attendent, relancez la même action quand ils sont passés ; un échec, un conflit, un droit manquant ou une pointe qui a changé arrête tout et garde le travail. Le nettoyage automatique suit les commits de fusion, pas squash ni rebase. En commande : `corral release prepare --repo <nom>`.

**Une seule source de vérité pour la version.**

| Type de projet | Source de vérité |
|---|---|
| node, python, rust | le manifeste (`package.json`, `pyproject.toml`, `Cargo.toml`) ; **Manifestes** l'aligne sur le tag publié, en écrivant directement les fichiers (un fichier modifié localement, non enregistré ou non commité demande d'abord s'il faut l'écraser) |
| go, docker, generic | le tag de version du dépôt ; un fichier `VERSION` à la racine, s'il existe, le suit |
| generic sans aucun tag | `version` de `corral.product.json`, version de départ |

`corral.product.json` ne recopie jamais une version qu'un autre fichier porte : une copie est signalée (**Retirer la copie**), et les documents lisent la version à sa source. La source de vérité est affichée sous la version, dans l'en-tête de l'écran.

**Série des tags.** Corral reconnaît `v1.2.0`, `1.2.0`, `api-v1.2.0`, `api/v1.2.0` et `@org/paquet@1.2.0` (la forme des espaces de travail npm et de changesets). La série du dépôt est, dans l'ordre : `tagPrefix` de `corral.release.json`, sinon `<nom du package.json>@` si de tels tags existent, sinon la série du tag de version le plus récent. Les tags `v…` plus anciens comptent dans la même série (l'historique avant un changement de nommage) ; les autres séries sont signalées à part, et les prochaines versions sont proposées dans la série du dépôt.

**Tout est comparé**, et chaque désaccord est dit avec sa solution :

| Constat | Solution proposée |
|---|---|
| la forge a des tags que ce clone n'a pas | **Récupérer les tags** (`git fetch --tags`) |
| la dernière version n'est pas dans ce clone | le décompte des commits part de la dernière version locale |
| le manifeste est en retard sur le dernier tag | **Aligner les manifestes** |
| le manifeste est en avance (version pas encore taguée) | **Préparer** le brouillon de cette version |
| la dernière version n'a pas de version publiée sur la forge | **Récupérer depuis le tag** (brouillon) |


### Lancer une version depuis GitHub Actions

Sans passer par l'extension : **Actions > pipeline > Run workflow**, sur la branche par défaut.

| Champ | Choix |
|---|---|
| `release` | `patch`, `minor`, `major` (saut de version), `next` (la pré-version suivante du même canal, ou sa version stable sur `latest`), `checks only` (les vérifications seulement, rien n'est publié) |
| `channel` | `latest` (stable), `rc`, `beta`, `alpha` |
| `version` | une version exacte (`1.4.0`, `2.0.0-rc.1`) au lieu du calcul |

Le job **new version** lit les tags de la série du dépôt (`tagPrefix` de `corral.release.json`, sinon `@org/dépôt@`, sinon la série la plus récente), pose le tag sur le commit lancé, puis relance le pipeline sur ce tag : les vérifications, la livraison de l'environnement du canal et la release GitHub suivent, exactement comme pour un tag créé depuis l'écran Versions. Un tag qui existe déjà est refusé. Un tag poussé par le jeton du workflow ne lance aucun workflow à lui seul : c'est la relance explicite qui le fait. Si une règle de protection des tags interdit leur création par GitHub Actions, le job échoue avec la règle en cause : créez la version depuis l'écran Versions.
<!-- corral:section:end id="s06" -->

<!-- corral:section:start id="s07" type="section" title="Documents" order="7" after="s06" -->
## Documents

Voir *documents*.
<!-- corral:section:end id="s07" -->

<!-- corral:section:start id="s08" type="section" title="Parcours" order="8" after="s07" -->
## Parcours

Un canevas d'étapes par dépôt : modèles (vue d'ensemble, audit local, livraison d'une fonctionnalité, préparation d'une version), étapes de lecture (contrôlées automatiquement), d'action et manuelles. Les liens se tirent du point à droite d'une étape vers la suivante ; un lien se sélectionne d'un clic et se supprime avec Suppr. Le fond se déplace à la souris, Ctrl + molette zoome, **Ajuster** cadre le tout, **Ranger** place les étapes en colonnes avec le moins de croisements. Les liens sortent et entrent à des hauteurs différentes et contournent les étapes sur leur chemin : ils ne se superposent pas. Le graphe du pipeline (plugin ci-graph) route ses liens de la même façon. **Lancer les contrôles** exécute les étapes prêtes dans l'ordre et s'arrête au premier échec. **Enregistrer** garde le parcours dans l'état de l'espace de travail.
<!-- corral:section:end id="s08" -->

<!-- corral:section:start id="s09" type="section" title="Sécurité" order="9" after="s08" -->
## Sécurité

Santé du dépôt (diagnostics git), recherche locale d'identifiants dans les fichiers suivis (les valeurs ne sont jamais affichées), protection de la branche par défaut et des branches et tags de version.
<!-- corral:section:end id="s09" -->

<!-- corral:section:start id="s10" type="section" title="Fichiers du projet" order="10" after="s09" -->
## Fichiers du projet

Deux panneaux : les fichiers du **dossier de départ**, qui valent pour toute la flotte (`corral.policy.json`, `corral.work.json`, `corral.licenses.json`, `corral.ecosystems.json`, `corral.ai.json`, `product.organization.json`, `legal/profile.json`), et ceux du **dépôt courant** (`corral.product.json`, `corral.release.json`). Pour chacun : état, résumé, création depuis un modèle ou modification ; vérificateur de licence ; fichiers de base du dépôt et inventaire.

**Toutes les clés, expliquées dans le fichier.** Un fichier créé par Corral contient toutes ses clés, avec des valeurs neutres (elles ne changent rien tant que vous ne les modifiez pas), et un bloc `"$doc"` qui explique chaque clé ; les clés facultatives sans valeur neutre y sont décrites avec un exemple. `$doc` n'est lu par aucun outil : vous pouvez le supprimer. Le premier administrateur de `corral.policy.json` est le compte connecté à la forge, le nom de `product.organization.json` vient de `CORRAL_ORG`.

**Clés manquantes.** Chaque fichier affiche les clés qui lui manquent ; **Compléter** ouvre un formulaire avec, pour chaque clé, une valeur proposée et son explication à côté. Seules les clés absentes sont ajoutées : une valeur existante n'est jamais changée, et le fichier est écrit directement. Dans l'éditeur de VS Code, les mêmes explications apparaissent au survol des clés, avec la complétion (schémas JSON de l'extension).
<!-- corral:section:end id="s10" -->

<!-- corral:section:start id="s11" type="section" title="Outils du dépôt et Intégrations" order="11" after="s10" -->
## Outils du dépôt et Intégrations

- **Outils du dépôt** : cloner, trouver des dépôts, importer un `repos.txt`, restaurer un bundle, initialiser, fichiers de départ, inventaire.
- **Intégrations** : jeton et administration de la forge, équipes et règles, sauvegarde de l'historique git, activité, audit, réglages.
<!-- corral:section:end id="s11" -->
