<!-- corral:section:start id="s01" type="intro" title="Prise en main" order="1" after="" -->
# Prise en main
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="1. Installer" order="2" after="s01" -->
## 1. Installer

Installez l'extension depuis sa page [Corral sur Open VSX](https://open-vsx.org/extension/Flipova/corral), Dans VSCodium, Cursor ou Windsurf (branchés sur Open VSX), recherchez **Flipova.corral** dans la vue Extensions. Dans VS Code, téléchargez le VSIX depuis cette page ou depuis les [versions GitHub](https://github.com/flipova/corral/releases), puis **Extensions : Installer à partir d'un VSIX**. L'icône Corral apparaît dans la barre d'activité, à gauche : elle ouvre des actions rapides et les commandes des plugins activés ; Corral lui-même s'ouvre au centre, dans un onglet qui peut passer dans une fenêtre à part (bouton Fenêtre, en haut).
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="2. Choisir le mode" order="3" after="s02" -->
## 2. Choisir le mode

Au premier lancement, sans dossier de départ, Corral demande comment l'utiliser (réglage `corral.mode`, modifiable ensuite depuis l'accueil) :

- **Simple** : Corral gère les dépôts git ouverts dans VS Code (un dossier git, ou un dossier qui en contient). Rien n'est ajouté aux dépôts ni à côté : `repos.txt` et `corral.env` sont gardés par VS Code, l'organisation vient de l'origine du premier dépôt. Modifications, branches, pull requests, tickets, pipelines, versions, sécurité, actions sur plusieurs dépôts, terminal, assistant et plugins sont là ; conformité, coffre, style, fichiers du projet, documents et parcours, qui vivent sur les fichiers d'un dossier de départ, sont cachés. Les dépôts rangés dans un autre dossier parent que la plupart sont signalés et laissés de côté.
- **Complet** : une flotte décrite par un dossier de départ (ci-dessous).
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="3. Mettre en place l'espace de travail (mode complet)" order="4" after="s03" -->
## 3. Mettre en place l'espace de travail (mode complet)

- **Extension installée seule** : **Mettre en place depuis une URL** demande l'URL de votre dépôt de départ, puis le dossier de l'espace de travail. Corral y clone le dossier de départ, propose de cloner toute la flotte à côté, écrit le fichier `.code-workspace` et l'ouvre.
- **Dossier déjà là** : ouvrez dans VS Code le dossier qui contient `repos.txt`, ou son dossier parent.
- **Nouveau** : **Créer repos.txt ici** écrit un `repos.txt` vide et ajoute `corral.env`, `corral.vault` et `.corral/` au `.gitignore`.
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="4. Suivre l'accueil" order="5" after="s04" -->
## 4. Suivre l'accueil

L'accueil montre huit étapes et met en avant la suivante :

| Étape | Ce que Corral vérifie | L'action proposée |
|---|---|---|
| Dossier de départ | `repos.txt` trouvé | Créer repos.txt |
| Forge | GitHub, GitLab, Gitea ou Forgejo joignable avec un jeton | Se connecter (jeton, page de création du jeton, ou GitHub CLI) |
| corral.env | `CORRAL_ORG` défini | Ouvrir Environnement |
| Coffre | `corral.vault` existe et est ouvert | Créer ou déverrouiller |
| Clones | chaque dépôt actif est cloné | Cloner ce qui manque |
| Conformité | chaque dépôt passe la base | Vérifier la flotte |
| Pipelines | chaque dépôt a un pipeline Corral | Ouvrir Pipelines |
| Version | une première version existe | Ouvrir Versions |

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
