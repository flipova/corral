<!-- corral:section:start id="s01" type="intro" title="Corral sur le téléphone" order="1" after="" -->
# Corral sur le téléphone

Le même Corral, sur un téléphone. Deux façons, qui vont ensemble :

- **Relié à l'ordinateur** (Android, iPhone, tout navigateur) : les écrans, les plugins et les questions du Corral qui tourne sur l'ordinateur. Ordinateur éteint, le téléphone agit seul sur la forge.
- **Sur le téléphone lui-même** (Android) : les dépôts, git, les plugins et le terminal sont sur le téléphone, qui n'a pas besoin d'ordinateur, et reste en phase avec lui.

Aucun autre service, aucun compte à créer. Désactivé par défaut.
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="Relier un téléphone à l'ordinateur" order="2" after="s01" -->
## Relier un téléphone à l'ordinateur

1. Sur l'ordinateur : Corral, écran **Téléphone** (ou la commande *Corral : Téléphone*). Choisissez comment le téléphone rejoint cet ordinateur, puis **Activer**.
2. Scannez le QR code avec l'appareil photo du téléphone, ou ouvrez l'adresse et tapez le code.
3. VS Code demande s'il faut autoriser ce téléphone. Répondez-y.
4. Dans le navigateur du téléphone, **Sur l'écran d'accueil**. Sur iPhone, l'application installée a sa propre mémoire : reliez-la avec un code à elle, par **Relier un téléphone**.

| Moyen | D'où | Ordinateur éteint | À savoir |
|---|---|---|---|
| **Tailscale** (conseillé) | de partout | oui | réseau privé, application gratuite des deux côtés, même compte. **Tout configurer** fait le reste |
| **Mon domaine, par Cloudflare** | de partout | oui | rien à installer sur le téléphone ; un domaine géré par Cloudflare. **Tout configurer** fait le reste. Cloudflare peut lire ce qui passe |
| **Mon adresse** | de partout | oui | une adresse https qui mène à `http://127.0.0.1:7717` ; la configuration de Caddy ou nginx est écrite pour vous. Qui gère le passage peut lire ce qui passe |
| **Même Wi-Fi** | sur place | non | rien à installer ; le navigateur avertit une fois pour le certificat de cet ordinateur |

### Tout configurer

Pour Tailscale et pour Cloudflare, un bouton lance les étapes l'une après l'autre, et continue tout seul quand chacune est faite :

| | Tailscale | Cloudflare |
|---|---|---|
| 1 | installe le programme, dans un terminal (ou ouvre sa page) | pareil, avec `cloudflared` |
| 2 | ouvre le navigateur pour se connecter, ou créer le compte gratuit | ouvre le navigateur pour se connecter et choisir le domaine |
| 3 | ouvre la page qui autorise HTTPS, la première fois : un clic | crée le tunnel et son entrée DNS ; une entrée qui existe déjà n'est jamais remplacée |
| 4 | lance `tailscale serve` sur le port 8443, et affiche le QR code | démarre le tunnel, et affiche le QR code |

Vous ne répondez qu'à ce que ces programmes demandent : l'administrateur de l'ordinateur, votre compte. Corral ne voit aucun mot de passe. Sur le téléphone, Tailscale demande son application, connectée avec le même compte ; les liens sont à l'écran.

Le tunnel Cloudflare démarre et s'arrête avec Corral. **Désactiver** laisse le tunnel et son entrée DNS dans votre compte, pour la prochaine fois ; pour les retirer, passez par la console de Cloudflare. Cloudflare limite ce qui est envoyé d'un coup (100 Mo avec l'offre gratuite) : un très gros dépôt passe mieux par Tailscale ou le Wi-Fi.

Une fois l'accès ouvert, Corral vérifie que l'adresse mène bien à lui, et le dit quand ce n'est pas le cas.

### Même Wi-Fi : « site inaccessible »

Tant qu'aucun téléphone n'a atteint l'ordinateur, l'écran **Téléphone** le dit et liste ce qu'il faut vérifier :

1. **Le pare-feu de l'ordinateur.** Windows bloque VS Code par défaut, et pour de bon une fois sa question fermée. **Autoriser** ouvre ce port seulement, au réseau local seulement (règle *Corral (phone)*), et désactive les règles qui bloquent VS Code ; Windows demande l'accord d'un administrateur. Sur un ordinateur géré par une entreprise, ou avec le pare-feu d'un antivirus, cela se règle là. macOS et Linux : l'écran dit où.
2. **Une autre adresse**, quand l'ordinateur en a plusieurs (câble et Wi-Fi, machines virtuelles).
3. **Le réseau** : le même Wi-Fi, pas les données mobiles, ni un réseau invité, qui isole les appareils ; pas de VPN.
4. Sinon **Tailscale**, qui se passe de tout cela.

VS Code doit être ouvert avec l'espace de travail : Corral tourne dedans. Une seule fenêtre à la fois sert le téléphone.
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="Ce que montre le téléphone relié" order="3" after="s02" -->
## Ce que montre le téléphone relié

- **Tous les écrans de Corral**, et les tableaux et graphes des plugins. Ce que VS Code demanderait (une confirmation, un nom, un choix, un dossier de l'ordinateur) s'affiche sur le téléphone qui a agi. Un fichier s'ouvre sur le téléphone et s'enregistre, sauf s'il a changé entre-temps sur l'ordinateur.
- **Surveillance**, aussi sur l'ordinateur : les pipelines et les pull requests ouvertes de toute la flotte. Relancer, annuler, fusionner (le commit affiché, ou rien), et l'état de l'ordinateur. L'écran se relit toutes les deux minutes tant qu'il est ouvert.
- **Sur un petit écran**, le bouton principal reste et les autres sont derrière `⋯` ; une longue explication montre trois lignes, un toucher l'ouvre.
- Ce qui n'a de sens que sur l'ordinateur (un terminal de VS Code, une fenêtre, un dossier dans l'explorateur) s'y ouvre, et le téléphone le dit.

### Les terminaux de l'ordinateur

Le plugin *Terminaux* (écran **Plugins**, **Activer**) montre les terminaux ouverts dans VS Code, un onglet chacun : ce qu'ils écrivent au fur et à mesure, une ligne pour taper, Ctrl+C, flèches, Tab et Échap pendant qu'un programme tourne, un nouveau terminal dans un dépôt.

La première fois, VS Code demande sur l'ordinateur si ce téléphone peut les utiliser : il pourra alors lancer n'importe quelle commande, comme vous. Faites-le à côté de l'ordinateur. L'accord prend fin quand le téléphone est retiré, ou avec **Téléphones** dans la vue du plugin, sur l'ordinateur.

Corral voit ce qui s'écrit à partir de l'activation du plugin, dans un shell que VS Code intègre (PowerShell, bash, zsh, fish). Pour le reste (`cmd.exe`, un programme plein écran, ce qui était là avant), **Écran** copie ce que montre le terminal.
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="Ordinateur éteint" order="4" after="s03" -->
## Ordinateur éteint

Seulement pour un téléphone autorisé : **Autoriser, même ordinateur éteint** en le reliant, ou le bouton de l'écran **Téléphone**. Il garde alors, chiffrés, les jetons de forge de la flotte, et parle lui-même aux forges.

| Marche | Attend l'ordinateur | Indisponible |
|---|---|---|
| Surveillance, pipelines et leurs journaux, lancement d'un workflow, pull requests, tickets, versions (lecture), et les plugins qui n'utilisent que la forge (*Runs sur la forge*) | git (commit, synchronisation, publication, branches), commandes `corral`, scripts, plugins qui utilisent l'ordinateur : mis dans une liste, proposés à son retour, cochés un par un | le coffre, les fichiers, les réglages |

Les autres écrans montrent le dernier état connu. Avec un `corral.policy.json`, le téléphone seul ne fait que lire : rôles et approbations se vérifient sur l'ordinateur. Un Gitea ou un Forgejo auto-hébergé doit accepter les requêtes venant de pages (`[cors]` dans `app.ini`) ; GitHub et GitLab le font.
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="Sur le téléphone lui-même (Android)" order="5" after="s04" -->
## Sur le téléphone lui-même (Android)

Tout l'espace de travail est dans les fichiers du téléphone, et Corral y tourne : le programme est l'extension de l'ordinateur, même version, sans VS Code.

1. Sur l'ordinateur, écran **Téléphone**, activé comme plus haut. Puis **Installer**, là ou sur le téléphone relié. L'ordinateur demande votre accord.
2. Sur le téléphone, installez **Termux** depuis [F-Droid](https://f-droid.org/packages/com.termux/). Celui du Play Store est une autre version.
3. Scannez le QR code affiché avec l'appareil photo du téléphone : la commande y apparaît, avec un bouton **Copier** (elle sert une fois, pendant 20 minutes). Collez-la dans Termux, Entrée. Elle installe Node.js, git et GitHub CLI, puis Corral, le dossier de départ, `corral.env` et le coffre.
4. Corral s'ouvre dans le navigateur : **Sur l'écran d'accueil**. Écran **Synchronisation**, choisissez les dépôts à copier.

Le dossier de départ de l'ordinateur doit être suivi par git.

| Sur le téléphone | |
|---|---|
| Dépôts | cloner, commiter, branches, fusions, publier, supprimer, comme sur l'ordinateur |
| **Fichiers** | les dossiers de l'espace de travail : ouvrir, modifier, créer, renommer, mettre de côté (`.corral-trash`) |
| **Terminaux** | commandes et scripts, plusieurs à la fois |
| Plugins, coffre, documents, assistant | pareil ; ce qui appelle un programme le demande dans Termux (`pkg install …`) |
| Runners | liste, activité, file, répartition, pipelines. Le téléphone n'en héberge pas : le runner de GitHub n'existe pas pour Android |

Les dépôts sont dans `~/corral` de Termux. Les autres applications les atteignent par le sélecteur de fichiers d'Android (Termux y apparaît comme un emplacement).

**Dans Termux** : `corral open`, `start`, `stop`, `status`, `sync`, `log`. Android peut fermer ce qui tourne écran éteint : retirez Termux de l'optimisation de la batterie. Avec l'application **Termux:Boot**, Corral démarre avec le téléphone.

**Sur iPhone ou iPad**, ce n'est pas possible : iOS ne laisse aucune application lancer git ou Node.js. Il reste le téléphone relié, et la forge sans l'ordinateur.
<!-- corral:section:end id="s05" -->

<!-- corral:section:start id="s06" type="section" title="Synchronisation" order="6" after="s05" -->
## Synchronisation

Écran **Synchronisation**, bouton **Synchroniser**, ou **Automatique** toutes les 5, 15 ou 60 minutes tant que Corral est ouvert. Ce qui passe d'un côté à l'autre : les commits et les branches, le travail en cours (modifications non commitées, nouveaux fichiers), `corral.env` et le coffre. Rien n'est commité sur vos branches pour cela, et rien n'est publié.

| Moyen | Quand | Quoi |
|---|---|---|
| **Direct** | le téléphone joint l'ordinateur (même adresse que le téléphone relié) et VS Code y est ouvert | tout |
| **Par la forge** | les deux ne se voient jamais : chacun dépose sa part, l'autre la prend plus tard. À activer sur les deux | les dépôts seulement : ni `corral.env`, ni le coffre |

Par la forge, le travail voyage dans des références cachées (`refs/corral/sync/…`) : ni branche, ni pull request, ni pipeline. Un dépôt public est refusé, puisque tout le monde pourrait les lire ; de même s'il contient des fichiers qui ressemblent à des secrets et que git n'ignore pas. **Nettoyer la forge** retire ces références.

### Quand les deux côtés ont changé

- Fichiers différents, ou lignes différentes : les deux sont gardés, tout seuls. Une branche ne fait qu'avancer.
- **Les mêmes lignes**, une branche avec des commits des deux côtés, la même clé de `corral.env`, le coffre : rien ne change, et l'écran demande.

| | Choix |
|---|---|
| Travail en cours | garder cet appareil, prendre l'autre, ou fusionner avec les marques de conflit |
| Branche | fusionner, ou garder les deux (l'autre devient une branche à part) |
| `corral.env` | garder, ou prendre, pour les clés qui diffèrent |
| Coffre | l'un des deux, en entier : il est chiffré |

Ce qui est remplacé est gardé : les 20 derniers états de chaque dépôt dans `refs/corral/backup/` (`git for-each-ref refs/corral/backup`), les réglages et le coffre dans `.corral/out/backups/sync/`.

**Pas synchronisé** : les fichiers que git ignore (`node_modules`, le `.env` d'un dépôt), les nouveaux fichiers de plus de 20 Mo, le contenu des fichiers Git LFS (git-lfs le reprend depuis la forge : `pkg install git-lfs`), les dossiers propres à un ordinateur (`CORRAL_WORKSPACE`, `CORRAL_OUT`…). Le coffre s'ouvre avec sa phrase de passe, tapée sur le téléphone. Il faut git 2.38 ou plus récent des deux côtés.
<!-- corral:section:end id="s06" -->

<!-- corral:section:start id="s07" type="section" title="Sécurité" order="7" after="s06" -->
## Sécurité

- Un téléphone entre avec un code (10 caractères, 5 minutes, 5 essais, une fois) **et** une réponse donnée dans VS Code. Il reçoit un jeton à lui ; l'ordinateur n'en garde que le SHA-256.
- Rien n'est servi en http simple hors de cet ordinateur.
- Un téléphone ne peut ni en faire entrer un autre, ni se donner plus de droits : cela se fait sur l'ordinateur.
- Une valeur du coffre ne s'affiche que sur l'écran qui l'a demandée. Un téléphone relié ne garde jamais le coffre, sa phrase de passe ni ses valeurs.
- Ordinateur éteint, un plugin tourne dans un worker sans réseau ni stockage ; il n'atteint la forge que par Corral, pour les dépôts de la flotte.
- **Un téléphone qui a son propre Corral** contient tout l'espace de travail : dépôts, coffre (chiffré), jetons de forge (chiffrés, avec une clé gardée dans les fichiers de Termux). L'installation demande un accord sur l'ordinateur, et la page ne répond que sur le téléphone lui-même. Verrouillez le téléphone.
- **Téléphone perdu** : écran **Téléphone**, **Retirer** : sa session se ferme aussitôt. S'il était autorisé ordinateur éteint, ou avait son propre Corral, révoquez aussi les jetons, sur la forge ; avec son propre Corral, il a aussi une copie du coffre, que l'ancienne phrase de passe ouvre toujours : remplacez les secrets eux-mêmes si elle peut être devinée.
<!-- corral:section:end id="s07" -->
