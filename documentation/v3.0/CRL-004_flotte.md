<!-- corral:section:start id="s01" type="intro" title="La flotte et repos.txt" order="1" after="" -->
# La flotte et repos.txt
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="Le format" order="2" after="s01" -->
## Le format

```
# Les applications
flipova.app
flipova.api

# en pause
# flipova.labs
```

- Une ligne = un nom de dépôt de l'espace de noms `CORRAL_ORG` sur la forge (lettres, chiffres, `.`, `_`, `-`). Les clones se font en https ou en ssh (`CORRAL_GIT_PROTOCOL`), git s'authentifie seul (gestionnaire d'identifiants ou clé ssh).
- `# nom` (sans espace après le nom) désactive le dépôt : il reste listé mais n'est ni cloné ni mis à jour. C'est la convention de la CLI.
- Une ligne de commentaire contenant des espaces (`# Les applications`) reste un commentaire.
- L'ordre des lignes est l'ordre de la flotte.

Corral réécrit le fichier ligne par ligne : commentaires, lignes vides et fins de ligne sont conservés. Un observateur relit `repos.txt`, `corral.env` et `corral.vault` dès qu'ils changent, y compris quand ils sont modifiés à la main ou par la CLI.
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="L'écran Dépôts" order="3" after="s02" -->
## L'écran Dépôts

| Action | Effet |
|---|---|
| **Ajouter** | ajoute le nom à `repos.txt` et le clone |
| **Créer sur la forge** | crée le dépôt dans l'organisation, le groupe ou votre espace (privé par défaut), l'ajoute, le clone et propose ses fichiers de base |
| **Depuis la forge** | liste les dépôts de l'espace de noms absents de `repos.txt`, ajoutés d'un clic |
| **Cloner ce qui manque** | clone tous les dépôts actifs absents |
| **Fetch / Pull partout** | `git fetch --prune` et `git pull --ff-only` sur chaque clone |
| Menu d'un dépôt | ouvrir dans Source, ajouter à l'espace VS Code, ouvrir dans une nouvelle fenêtre, afficher le dossier, activer ou désactiver, monter, descendre, retirer de `repos.txt`, supprimer |
| **Fichier d'espace de travail** | écrit `<CORRAL_ORG>.code-workspace` dans le dossier des clones, avec le dossier de départ et les clones actifs ; ensuite il suit tout seul (voir ci-dessous) |

Les filtres (*À cloner*, *Modifiés*, *En retard*, *Désactivés*) et la recherche s'appliquent à la liste. Les **clones absents de repos.txt** (dossiers git du dossier parent non listés) s'ajoutent d'un clic.

### Importer un dossier local

Si `<espace de travail>/<dépôt>` existe déjà sans git, **Importer le dossier local** (ou **Ajouter**, **Créer sur la forge**, **Cloner ce qui manque**, `corral clone <nom>`) l'adopte sur place. Corral vérifie d'abord l'accès git à la forge ; si l'API répond que le dépôt n'existe pas, il propose d'en créer un, privé et vide. Une erreur de droits ou de réseau ne crée jamais rien.

La liste des fichiers est montrée avant la confirmation ; votre `.gitignore` est respecté et les noms évidents de fichiers secrets sont refusés. Relisez la liste : ce n'est pas une recherche complète de secrets. Ensuite :

- dépôt distant vide : le premier commit est publié et la branche suit origin ;
- dépôt distant avec un historique : la branche par défaut et les fichiers distants restent, vos changements arrivent sur une nouvelle branche `corral/import-…`, à fusionner par une pull request ;
- jamais d'envoi forcé, de remise à zéro des fichiers locaux ni de suppression à distance. Un fichier et un dossier du même nom, ou un dépôt imbriqué, est signalé.

Retirer un dépôt de `repos.txt` ne supprime jamais son clone. Le dossier de départ n'est jamais listé comme un dépôt.

### Supprimer un dépôt

Le menu d'un dépôt, la barre de la sélection et le menu de l'écran proposent **Supprimer…** ; en commande, `corral repos delete`. Un dépôt absent de `repos.txt` se supprime depuis **Depuis la forge**, sur sa ligne. Sans nom, la liste réunit les dépôts de `repos.txt`, les clones de l'ordinateur et ceux de la forge, archivés compris. Au choix : le dossier de cet ordinateur, le dépôt sur la forge, ou les deux.

Chaque dépôt est supprimé **là où il vit** : l'origin de son clone donne la forge et l'organisation ; sans clone, c'est la forge de `corral.env`. GitHub, GitLab, Gitea et Forgejo peuvent être mêlés dans une même suppression, chacun avec son propre jeton. **Depuis la forge** liste aussi les autres forges des clones et des comptes de travail. Une adresse entière vise un dépôt précis : `corral repos delete codeberg.org/acme/labs`. Un refus sur une forge n'arrête pas les autres.

1. **Ce qui serait perdu est montré** : fichiers non commités, commits présents seulement ici, remises, pull requests ouvertes, dépôts de la flotte qui en ont encore besoin.
2. **Le nom est retapé** : `<organisation>/<dépôt>` pour un seul, `supprimer <nombre>` pour plusieurs.
3. **L'historique est archivé**, puis relu : branches et tags dans `.corral/out/backups/repos/<dépôt>-<date>.bundle`. Une archive qui échoue arrête la suppression de ce dépôt. `git clone <fichier> <dossier>` la rouvre. `--no-archive` s'en passe.
4. La forge supprime, puis le dossier part à la **corbeille** de l'ordinateur, et `repos.txt` suit.

| Forge | Droit nécessaire | Retour possible |
|---|---|---|
| GitHub | administrateur, jeton avec `delete_repo` (`gh auth refresh -s delete_repo`) ou jeton fin avec *Administration* | la plupart des dépôts, 90 jours, dans les réglages de l'organisation |
| GitLab | propriétaire, jeton `api` | selon l'instance, quelques jours |
| Gitea, Forgejo | propriétaire, jeton qui écrit les dépôts | aucun : il reste l'archive |

Un jeton GitHub sans ce droit est signalé avant toute archive, avec le jeton réellement utilisé et la façon de le corriger. Une fenêtre donne la commande, `gh auth refresh -h github.com -s delete_repo`, et **Donner le droit** la lance dans un terminal ; la suppression continue ensuite.

L'archive ne contient ni tickets, ni pull requests, ni versions publiées, ni wiki. Un dépôt dont les gros fichiers sont dans Git LFS n'est pas supprimé tant que vous n'ajoutez pas `--no-archive`. Un dépôt qu'un autre demande dans `repos.deps.txt` reste sur la forge : mettez d'abord la carte à jour. Le dossier de départ n'est jamais supprimé, et un dépôt renommé ne l'est que sous son nom actuel. Les valeurs du coffre restent.

Le menu de l'écran propose aussi **Mettre en place un autre espace de travail**.
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="En commandes" order="4" after="s03" -->
## En commandes

```
corral repos list
corral repos add flipova.labs [--no-clone]
corral repos off flipova.labs
corral repos up flipova.api
corral repos strays
corral repos delete flipova.labs [--local | --remote] # dossier, forge, ou les deux
corral repos remote [--all] # les dépôts de la forge absents de repos.txt
corral repos pick         # cocher les dépôts de la forge à ajouter
corral bootstrap          # clone ce qui manque et écrit le fichier d'espace de travail
corral fetch [--repo …]
corral pull [--repo …]
corral exec -- status -sb # une commande git sur chaque clone
corral init flipova.labs [--public]
```

Quand l'espace de travail est ouvert, Corral change ses dossiers un par un, en attendant que VS Code ait fini chaque changement : deux changements à la fois font échouer VS Code (« Unable to write into the file »). Si le fichier `.code-workspace` n'est pas lisible (erreur de syntaxe), Corral le dit avec l'erreur.
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="Actions sur plusieurs dépôts" order="5" after="s04" -->
## Actions sur plusieurs dépôts

Les cases n'apparaissent qu'après **Sélectionner** (un second clic les cache et vide la sélection). Deux filtres se combinent avec la recherche : la portée (**Flotte**, **Activés**, **Clonés**) et l'état (**Tous**, **À cloner**, **Modifiés**, **En retard**, **Désactivés**). **Sélectionner ce qui est affiché** coche exactement ce qui passe ces filtres, par exemple tous les dépôts clonés et modifiés.

Cochez des dépôts (un clic sur la ligne suffit) : une barre propose **Activer**, **Désactiver**, **Cloner**, **Fetch**, **Pull**, **Vérifier** (conformité), **Ajouter à VS Code**, **Écraser…** (ci-dessous), **Nettoyer les branches** (les branches fusionnées, locales et sur la forge ; une branche non fusionnée reste et est signalée), **Retirer de repos.txt** (une seule confirmation, une seule écriture de `repos.txt`) et **Supprimer…**. Les actions longues passent d'un dépôt à l'autre ; un échec n'arrête pas les suivants. En commande : `corral repos bulk <on|off|remove|clone|fetch|pull|check|folder|prune|overwrite> <dépôt>…`.

**Tout écraser…** (barre d'outils), **Écraser…** (sélection) ou `corral repos overwrite [nom]… [--with origin|local]` mettent un côté à la place de l'autre sur chaque dépôt qui diffère d'origin, par exemple après la réécriture d'un historique :

- **le local par origin** : chaque branche locale devient celle d'origin ; ses commits restent dans `corral-backup/<branche>`, les fichiers en cours dans une remise ;
- **origin par le local** : origin reçoit chaque branche locale (force-with-lease : refusé si quelqu'un a poussé entre-temps) ; la pointe remplacée reste dans `corral-backup/origin-<branche>`. Les branches par défaut sont laissées telles quelles sauf demande (`--default-branch`), et une branche protégée refuse.

Corral lit tout d'abord et dit, pour chaque dépôt, combien de commits partent et combien d'entre eux portent un changement absent de l'autre côté (aucun après une réécriture). Une seule confirmation ; pour écraser origin, un mot est aussi à taper.
<!-- corral:section:end id="s05" -->

<!-- corral:section:start id="s06" type="section" title="Le fichier d'espace de travail suit la flotte" order="6" after="s05" -->
## Le fichier d'espace de travail suit la flotte

Une fois écrit, `<CORRAL_ORG>.code-workspace` est tenu à jour sans rien demander :

- un dépôt activé dont le dossier est là (cloné, ou simple dossier), et le **pack d'assets trouvé** (local ou cloné, listé ou non) y sont toujours ; un dépôt désactivé ou retiré de `repos.txt` en sort ;
- s'il est **ouvert**, Corral passe par VS Code (qui écrit lui-même son fichier) et n'applique que ce qui a changé dans la flotte : un dossier que vous avez fermé à la main n'est pas rouvert ;
- s'il n'est pas ouvert, il est fusionné sur le disque : vos réglages (`settings`, `extensions`, `launch`, `tasks`), l'ordre et le nom des dossiers et les dossiers qui ne sont pas des dépôts de la flotte sont gardés ; un dossier ajouté dans une autre fenêtre VS Code y est ajouté ;
- un fichier illisible (JSON invalide) n'est jamais réécrit : Corral le signale.
<!-- corral:section:end id="s06" -->

<!-- corral:section:start id="s07" type="section" title="Le départ dans l'écran Dépôts" order="7" after="s06" -->
## Le départ dans l'écran Dépôts

En tête de l'écran Dépôts, le bandeau **Départ** montre l'état git du dossier de départ (branche, fichiers modifiés, commits à publier ou en retard) et ses opérations : **Fetch**, **Synchroniser** (récupère la branche depuis origin), **Publier** et **Modifications**, qui ouvre l'écran Modifications sur le départ pour sauvegarder et commiter ses fichiers. Le départ est aussi la première entrée du sélecteur de dépôt (« Départ · nom »).
<!-- corral:section:end id="s07" -->

<!-- corral:section:start id="s08" type="section" title="Bots de mise à jour sans accumulation" order="8" after="s07" -->
## Bots de mise à jour sans accumulation

`corral deps bots` écrit un `.github/dependabot.yml` qui ne s'accumule pas : chaque semaine, les versions mineures et correctifs d'un dossier arrivent groupés dans une seule pull request, une version majeure arrive seule, 3 pull requests ouvertes au plus, 3 jours d'attente après une publication, messages `build(deps)`. Quand le projet lit des paquets privés (scope sur GitHub Packages, dépendances git), les registres sont déclarés avec des secrets **Dependabot** (`CORRAL_PACKAGES_TOKEN`, `ORG_READ_TOKEN`) : sans eux, chaque passage de Dependabot échoue.

**Ranger les bots** (sélection de la flotte, écran Pull requests, ou `corral deps tidy`) ferme les pull requests remplacées par une plus récente pour la même dépendance, ferme celles dont la CI échoue depuis plus de 7 jours (`--days`) avec un commentaire, et supprime les branches de bots sans pull request ouverte (fusionnées ou fermées). Rien n'est relancé et rien n'est perdu : la version suivante revient comme nouvelle pull request, et `@dependabot reopen` rouvre une pull request fermée. Une pull request en échec récente reste ouverte.
<!-- corral:section:end id="s08" -->
