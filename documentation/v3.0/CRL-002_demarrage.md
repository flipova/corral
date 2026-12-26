<!-- corral:section:start id="s01" type="intro" title="Prise en main" order="1" after="" -->
# Prise en main
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="1. Installer" order="2" after="s01" -->
## 1. Installer

Installez l'extension depuis sa page [Corral sur Open VSX](https://open-vsx.org/extension/Flipova/corral). Dans VSCodium, Cursor ou Windsurf (branchés sur Open VSX), recherchez **Flipova.corral** dans la vue Extensions. Dans VS Code, téléchargez le VSIX depuis cette page ou depuis les [versions GitHub](https://github.com/flipova/corral/releases), puis **Extensions : Installer à partir d'un VSIX**. L'icône Corral apparaît dans la barre d'activité, à gauche : elle ouvre des actions rapides et les commandes des plugins activés ; Corral lui-même s'ouvre au centre, dans un onglet qui peut passer dans une fenêtre à part (bouton Fenêtre, en haut).
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="2. Choisir le mode" order="3" after="s02" -->
## 2. Choisir le mode

Au premier lancement, sans dossier de départ, Corral demande comment l'utiliser (réglage `corral.mode`, modifiable ensuite depuis l'accueil) :

- **Simple** : Corral gère les dépôts git ouverts dans VS Code (un dossier git, ou un dossier qui en contient). Rien n'est ajouté aux dépôts ni à côté : `repos.txt` et `corral.env` sont gardés par VS Code, l'organisation vient de l'origine du premier dépôt. Modifications, branches, pull requests, tickets, pipelines, versions, sécurité, actions sur plusieurs dépôts, terminal, assistant et plugins sont là ; conformité, coffre, style, fichiers du projet, documents et parcours, qui vivent sur les fichiers d'un dossier de départ, sont cachés. Les dépôts rangés dans un autre dossier parent que la plupart sont signalés et laissés de côté.
- **Complet** : une flotte décrite par un dossier de départ (ci-dessous).
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="3. Mettre en place l'espace de travail (mode complet)" order="4" after="s03" -->
## 3. Mettre en place l'espace de travail (mode complet)

Trois situations, trois boutons sur l'accueil :

| Vous avez | Choisissez |
|---|---|
| Rien encore, ni sur cet ordinateur ni sur une forge | **Partir de zéro** |
| Un dépôt de départ sur une forge (votre équipe utilise déjà Corral) | **J'ai déjà un dépôt de départ (URL)** |
| Le dossier sur cet ordinateur | **Ouvrir un dossier** : celui qui contient `repos.txt`, ou son parent |

### Partir de zéro

Corral demande cinq choses, puis écrit tout après une seule confirmation (aussi **Corral : Mettre en place un espace de travail de zéro**, ou `corral new-workspace`) :

1. **Le dossier de l'espace de travail**, où vont le dossier de départ et les clones. Un dépôt git peut aussi être choisi : il devient le dossier de départ, ou le dossier de départ est créé à côté.
2. **La forge** : GitHub, GitLab, Codeberg, ou votre serveur (GitHub Enterprise, GitLab, Gitea, Forgejo). Quand des clones sont déjà dans le dossier, la forge et l'organisation d'où ils viennent sont proposées en premier. **Pas de forge pour l'instant** est un choix : tout reste sur l'ordinateur.
3. **L'organisation**, le groupe ou le compte qui possède les dépôts.
4. **Le nom du dossier de départ**, et les clones déjà présents qui rejoignent la flotte.
5. **La forge, encore** : y mettre le dossier de départ (dépôt privé), puis cocher les dépôts de l'organisation qui forment la flotte.

Ce qui est écrit : `repos.txt`, `corral.env`, `README.md` (comment un collègue rejoint), `.gitignore`, et un dépôt git. Un fichier déjà là est gardé. `corral.env`, `corral.vault` et `.corral/` ne quittent jamais l'ordinateur : Corral refuse d'envoyer le dossier si git suit déjà l'un d'eux.

L'étape 5 peut attendre ou échouer (pas encore de jeton, nom déjà pris) : le dossier fonctionne tel quel, et l'accueil propose **Le mettre sur la forge** (`corral starter publish`) et **Choisir les dépôts** (`corral repos pick`) quand vous le voulez. Une fois le dossier sur la forge, l'organisation et l'hôte quittent `corral.env` : le remote git les dit.

Si la forge a déjà un dépôt de ce nom avec du contenu, rien n'est écrasé : c'est sans doute votre dépôt de départ, à mettre en place depuis son URL.

### Depuis l'URL d'un dépôt de départ

Corral demande l'URL, puis le dossier de l'espace de travail. Il y clone le dossier de départ, propose de cloner toute la flotte à côté, écrit le fichier `.code-workspace` et l'ouvre. Le coffre n'est pas dans git : demandez à un collègue un export protégé (*Le coffre*).
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="4. Suivre l'accueil" order="5" after="s04" -->
## 4. Suivre l'accueil

L'accueil montre dix étapes et met en avant la suivante :

| Étape | Ce que Corral vérifie | L'action proposée |
|---|---|---|
| Dossier de départ | `repos.txt` trouvé | Mettre en place de zéro |
| Forge | GitHub, GitLab, Gitea ou Forgejo joignable avec un jeton | Se connecter (jeton, page de création du jeton, ou GitHub CLI) |
| corral.env | l'organisation est connue (remote git ou `CORRAL_ORG`) | Ouvrir Environnement |
| Dossier de départ sur la forge | il a un remote qui l'a reçu | Le mettre sur la forge |
| Dépôts | `repos.txt` en liste au moins un | Choisir les dépôts |
| Coffre | `corral.vault` existe et est ouvert | Créer ou déverrouiller |
| Clones | chaque dépôt actif est cloné | Cloner ce qui manque |
| Conformité | chaque dépôt passe la base | Vérifier la flotte |
| Pipelines | chaque dépôt a un pipeline Corral | Ouvrir Pipelines |
| Version | une première version existe | Ouvrir Versions |

Ce qu'il y a à régler en plus (jetons, variables de la forge, réglages de VS Code) est dans *Réglages à faire*.

La même progression apparaît dans la vue *Flotte* et dans la visite guidée **Corral : Mise en place guidée**.
<!-- corral:section:end id="s05" -->

<!-- corral:section:start id="s06" type="section" title="5. Travailler" order="6" after="s05" -->
## 5. Travailler

- **Ctrl+K** : aller à un écran, un dépôt ou une commande.
- Le sélecteur en haut de chaque écran choisit le **dépôt courant** des écrans Source, Pull requests, Tickets, Pipelines, Versions, Documentation, Parcours et Sécurité.
- **Ctrl+\`** : le mini terminal `corral` sous l'écran courant.
- La barre d'état indique le nombre de dépôts à cloner et si le coffre est ouvert.
<!-- corral:section:end id="s06" -->

<!-- corral:section:start id="s07" type="section" title="Raccourcis" order="7" after="s06" -->
## Raccourcis

| Raccourci | Action |
|---|---|
| Ctrl+Alt+C (Cmd+Alt+C) | Ouvrir Corral |
| Ctrl+Alt+T (Cmd+Alt+T) | Terminal VS Code Corral |
| Ctrl+K | Recherche rapide dans le panneau |
| Ctrl+\` | Dock du mini terminal |
<!-- corral:section:end id="s07" -->
