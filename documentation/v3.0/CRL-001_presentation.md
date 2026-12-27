<!-- corral:section:start id="s01" type="intro" title="Présentation de Corral 3 pour VS Code" order="1" after="" -->
# Présentation de Corral 3 pour VS Code

Corral pilote une **flotte de dépôts** depuis VS Code : la liste des projets (`repos.txt`), leur clonage et leur mise à jour, leur conformité à une base commune, la configuration de l'espace de travail (`corral.env`), les secrets chiffrés de chaque dépôt (`corral.vault`), puis, dépôt par dépôt, le code source, les pull requests, les tickets, les pipelines, les versions et la documentation.

L'extension est autonome : aucune CLI à installer, aucune dépendance npm à l'exécution. Elle lit et écrit les mêmes fichiers que l'ancienne CLI `corral`, qui reste utilisable en parallèle.
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="En bref" order="2" after="s01" -->
## En bref

| | |
|---|---|
| **Où** | L'icône Corral dans la barre d'activité ouvre Corral au centre, dans un onglet (Ctrl+Alt+C), détachable dans une fenêtre à part. |
| **Guidé** | L'accueil montre les dix étapes de mise en place et la prochaine action. La visite guidée *Piloter sa flotte avec Corral* reprend le parcours pas à pas. |
| **Sur le téléphone** | Les mêmes écrans sur un téléphone relié à l'ordinateur ; sur Android, tout l'espace de travail sur le téléphone, synchronisé. Voir CRL-020. |
| **Au clavier** | Ctrl+K cherche un écran, un dépôt ou une commande. Ctrl+\` ouvre le mini terminal en bas de chaque écran. |
| **En ligne de commande** | Chaque action des écrans existe en commande `corral …`, dans le panneau ou dans un terminal VS Code *Corral* (Ctrl+Alt+T). |
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="Prérequis" order="3" after="s02" -->
## Prérequis

- VS Code 1.85 ou plus récent, Git.
- Une forge parmi **GitHub** (github.com, Enterprise), **GitLab** (gitlab.com, auto-hébergé), **Gitea** ou **Forgejo** (Codeberg compris), et un jeton d'accès. Corral passe par l'API de la forge : aucune CLI de forge n'est nécessaire. Sur GitHub, une connexion GitHub CLI existante est réutilisée si elle est là. Détails : *forges*.
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="Captures de l'interface" order="4" after="s03" -->
## Captures de l'interface

![Accueil](https://raw.githubusercontent.com/flipova/corral/main/media/screens/home-light.png)

*Accueil*

![Dépôts de la flotte](https://raw.githubusercontent.com/flipova/corral/main/media/screens/fleet-light.png)

*Dépôts de la flotte*

![Branches, en graphe](https://raw.githubusercontent.com/flipova/corral/main/media/screens/branches-graph-light.png)

*Branches, en graphe*

![Versions](https://raw.githubusercontent.com/flipova/corral/main/media/screens/releases-light.png)

*Versions*

![Pipelines](https://raw.githubusercontent.com/flipova/corral/main/media/screens/ci-light.png)

*Pipelines*

![Éditeur de documents](https://raw.githubusercontent.com/flipova/corral/main/media/screens/documents-editor-light.png)

*Éditeur de documents*

![Documents : zones à remplir](https://raw.githubusercontent.com/flipova/corral/main/media/screens/documents-fill-light.png)

*Documents : zones à remplir*

![Documentation consolidée (audit)](https://raw.githubusercontent.com/flipova/corral/main/media/screens/consolidated-audit.png)

*Documentation consolidée (audit)*

![Modèles et charte](https://raw.githubusercontent.com/flipova/corral/main/media/screens/documents-pack-light.png)

*Modèles et charte*

![Parcours](https://raw.githubusercontent.com/flipova/corral/main/media/screens/flows-light.png)

*Parcours*

![Coffre](https://raw.githubusercontent.com/flipova/corral/main/media/screens/vault-light.png)

*Coffre*

![Assistant](https://raw.githubusercontent.com/flipova/corral/main/media/screens/assistant-light.png)

*Assistant*

![Plugins](https://raw.githubusercontent.com/flipova/corral/main/media/screens/plugins-light.png)

*Plugins*

![Style de l'organisation](https://raw.githubusercontent.com/flipova/corral/main/media/screens/style-light.png)

*Style de l'organisation*

![Connecteurs](https://raw.githubusercontent.com/flipova/corral/main/media/screens/connectors-light.png)

*Connecteurs*

![Fichiers du projet](https://raw.githubusercontent.com/flipova/corral/main/media/screens/files-light.png)

*Fichiers du projet*

![Sorties](https://raw.githubusercontent.com/flipova/corral/main/media/screens/outputs-light.png)

*Sorties*

![Thème sombre](https://raw.githubusercontent.com/flipova/corral/main/media/screens/home-dark.png)

*Thème sombre*

![Style de l'organisation (pack d'assets)](https://raw.githubusercontent.com/flipova/corral/main/media/screens/appearance-organization-light.png)

*Style de l'organisation (pack d'assets)*
<!-- corral:section:end id="s04" -->
