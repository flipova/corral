# Prise en main

## 1. Installer

Installez le VSIX (**Extensions : Installer à partir d'un VSIX**). L'icône Corral apparaît dans la barre d'activité, à gauche. Elle ouvre Corral au centre, dans un onglet (la barre latérale se referme) ; l'onglet peut s'ouvrir dans une fenêtre à part (bouton Fenêtre, en haut).

## 2. Choisir le mode

Au premier lancement, sans dossier de départ, Corral demande comment l'utiliser (réglage `corral.mode`, modifiable ensuite depuis l'accueil) :

- **Simple** : Corral gère les dépôts git ouverts dans VS Code (un dossier git, ou un dossier qui en contient). Rien n'est ajouté aux dépôts ni à côté : `repos.txt` et `corral.env` sont gardés par VS Code, l'organisation vient de l'origine du premier dépôt. Modifications, branches, pull requests, tickets, pipelines, versions, sécurité, actions sur plusieurs dépôts, terminal, assistant et plugins sont là ; conformité, coffre, style, fichiers du projet, documents et parcours, qui vivent sur les fichiers d'un dossier de départ, sont cachés. Les dépôts rangés dans un autre dossier parent que la plupart sont signalés et laissés de côté.
- **Complet** : une flotte décrite par un dossier de départ (ci-dessous).

## 3. Mettre en place l'espace de travail (mode complet)

- **Extension installée seule** : **Mettre en place depuis une URL** demande l'URL de votre dépôt de départ, puis le dossier de l'espace de travail. Corral y clone le dossier de départ, propose de cloner toute la flotte à côté, écrit le fichier `.code-workspace` et l'ouvre.
- **Dossier déjà là** : ouvrez dans VS Code le dossier qui contient `repos.txt`, ou son dossier parent.
- **Nouveau** : **Créer repos.txt ici** écrit un `repos.txt` vide et ajoute `corral.env`, `corral.vault` et `.corral/` au `.gitignore`.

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

## 5. Travailler

- **Ctrl+K** : aller à un écran, un dépôt ou une commande.
- Le sélecteur en haut de chaque écran choisit le **dépôt courant** des écrans Source, Pull requests, Tickets, Pipelines, Versions, Documentation, Parcours et Sécurité.
- **Ctrl+\`** : le mini terminal `corral` sous l'écran courant.
- La barre d'état indique le nombre de dépôts à cloner et si le coffre est ouvert.

## Raccourcis

| Raccourci | Action |
|---|---|
| Ctrl+Alt+C (Cmd+Alt+C) | Ouvrir Corral |
| Ctrl+Alt+T (Cmd+Alt+T) | Terminal VS Code Corral |
| Ctrl+K | Recherche rapide dans le panneau |
| Ctrl+\` | Dock du mini terminal |
