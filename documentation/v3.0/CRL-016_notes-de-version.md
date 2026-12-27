<!-- corral:section:start id="s01" type="intro" title="Notes de version" order="1" after="" -->
# Notes de version
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="Depuis 4.1.2" order="2" after="s01" -->
## Depuis 4.1.3

- **Le modèle du coffre décide où va chaque clé** (`place`, `from`, `repos`, `keep` dans `corral.vault-template.json`), pour Publier et pour *Coffre et forge* 5.0, qui ne devine plus rien d'après les pipelines ni le code. Un dépôt à la fois, **Bring to the template** remet sa forge en ordre, **Rebuild everything** repart du coffre, et les exceptions sont une liste. Un modèle qui ne donne aucune place ne change rien.
- **Ce qui vient d'être supprimé** d'une forge ne revient plus à la lecture suivante.
- Pour les plugins : `corral.forge.check(dépôt)`, `corral.forge.apply(dépôt, { keys, reset })`, `corral.vault.keep`, `corral.vault.expect`, `corral.vault.describe`.
- **Pour les plugins** : une action avec `inline: true` et une seule liste s'affiche en liste dans la barre de son tableau.

## Depuis 4.1.2

- **Où va chaque clé du coffre** : une seule place, décidée par qui la lit, dans les mots de chaque forge. Elle ne bouge plus quand une valeur change, deux valeurs pour une place sont demandées au lieu de s'écraser, et Publier retire les copies oubliées. Vos choix sont gardés dans `corral.vault-places.json`. *Coffre et forge* 3.0 a une ligne par clé.
- **Autant d'environnements qu'il en faut** : `CORRAL_ENVIRONMENTS=dev, qa, staging, eu=production-eu, prod` (Coffre ▸ ⋮ ▸ Environnements…). Chaque écran, commande et plugin du coffre suit la liste. Sans elle, rien ne change.
- **Clés d'organisation** sur chaque forge (le groupe sur GitLab) : choisies pour une clé, pour tous les dépôts qui la partagent. Sur GitHub, choisie avant le plan payant, la clé reste au dépôt et se déplace d'elle-même le jour où le plan le permet.
- **Entraîner un modèle** dans le pipeline (`ci/lib/model-train`, étape `train`) : sur un runner, un serveur à vous, Google Colab ou Kaggle, choisi à chaque lancement. Le plugin *models* lance les entraînements et connecte chaque endroit en un clic. `ci/lib/hf-publish` publie sur Hugging Face.
- **Ce qui choisit la machine d'un job** (`runs-on`, `if`) est lu avant son environnement : une telle clé va maintenant au dépôt, là où la forge la lit.
- **Back to the flow** revient au graphe, tel qu'il était.
- **`corral` dans tous les terminaux de VS Code**, PowerShell compris : rien à installer, ouvrez un nouveau terminal.
- **Import d'un `.env`** : les environnements se choisissent, pour tout le fichier ou clé par clé ; plus rien ne va dans `dev` par défaut, ni depuis l'écran ni en commande (`--env staging,prod`, `--keep`). L'ajout d'une clé accepte aussi plusieurs environnements.
- **Un site dans un projet d'un autre type** (Python, Go…) : une piste installée avec `node-install` reçoit Node.js, et sa livraison installe et construit avant de publier. Dans un pipeline regroupé, la copie propre avant les contrôles de sécurité lit le dépôt avec le jeton du job, pas avec celui des dépendances.
- **La recherche dans le code se demande** (*Coffre et forge* 3.2) : une clé, les lignes cochées ou tout, dans le seul dépôt de la clé. L'écran s'ouvre sans elle. Pour les plugins : `corral.code.usage(clés, { repos })`.
- **Les vues des plugins s'affichent pendant qu'elles chargent** : l'onglet s'ouvre tout de suite, avec ce qui est connu, puis se complète. Pour les plugins : `corral.show(vue)`, et `corral.forge.keys(dépôt, { maxAge })`, qui ne relit la forge que si ce qu'il sait est plus vieux, ou après un changement fait depuis Corral.
- **Une question ne se ferme plus quand on clique ailleurs** (un code à chercher dans le navigateur, un formulaire en cours) : Échap ou Annuler la ferme.
- **Les modèles ont leurs propres versions** : un commit `chore(model): …` n'appelle plus de version du projet.
- **GitLab** : une valeur commune à tous les environnements va dans la portée `*`, comme annoncé, et non plus dans chacune.
- **Publier** ne propose plus de tout mettre dans le dépôt ou dans l'environnement : c'est ce qui les mélangeait. La place se choisit clé par clé.
- **Supprimer un dépôt** sans en avoir le droit : une fenêtre donne la commande `gh auth refresh` et la lance.
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="4.1.2" order="3" after="s02" -->
## 4.1.2

- **Un téléphone plus dense** : les boutons qui prenaient plusieurs lignes sont derrière un seul `⋯`, un bouton seul reste à côté de son texte, les longues explications sont repliées (un toucher les ouvre), les menus montent du bas, les tableaux des plugins sont des cartes compactes. Toucher à côté d'un menu le ferme sans appuyer sur ce qu'il y a dessous.
- **Ordre de la file des runners** (*Runners de CI* 1.16) : glissez un job en attente pour qu'il passe d'abord.
- Un tableau de plugin peut se réordonner à la main (`reorder`), à la souris, au doigt ou au clavier.
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="4.1.1" order="4" after="s03" -->
## 4.1.1

- **Le chemin jusqu'au téléphone, configuré en un clic** : Tailscale, ou un tunnel Cloudflare sur votre domaine ; la configuration de Caddy ou nginx est écrite pour vous ; Corral vérifie que l'adresse mène à lui. Tailscale sans HTTPS autorisé n'échoue plus sans rien dire : sa page s'ouvre.
- **Même Wi-Fi** : un téléphone qui ne passe pas est aidé : pare-feu de Windows ouvert depuis l'écran **Téléphone**, choix de l'adresse, `http://` mené à `https://` ; l'adresse du vrai réseau passe avant celles des machines virtuelles.
- **Installer sur Android** : un QR code ouvre la commande sur le téléphone, avec son bouton **Copier**.
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="4.1.0" order="5" after="s04" -->
## 4.1.0

- **Corral sur le téléphone lui-même** (Android, dans Termux) : un bouton l'installe depuis l'ordinateur, avec l'espace de travail dans les fichiers du téléphone : dépôts, git, plugins, fichiers, terminaux, sans VS Code et sans l'ordinateur.
- **Synchronisation** entre le téléphone et l'ordinateur, à la main ou automatique : branches, travail en cours, `corral.env`, coffre ; directe, ou par des références cachées de la forge pour les dépôts privés. Ce que les deux ont changé attend un choix, et ce qui est remplacé est gardé.
<!-- corral:section:end id="s05" -->

<!-- corral:section:start id="s06" type="section" title="4.0.0" order="6" after="s05" -->
## 4.0.0

- **Corral sur le téléphone** : tous les écrans, plugins et questions sur un téléphone, relié par QR code et autorisé dans VS Code ; ordinateur éteint, le téléphone agit seul sur la forge et garde le reste pour son retour.
- **Surveillance** : les pipelines et les pull requests de toute la flotte sur un écran ; relancer, annuler, fusionner.
- **Supprimer des dépôts** : le dossier de l'ordinateur, le dépôt sur la forge, ou les deux, sur GitHub, GitLab, Gitea et Forgejo. Ce qui serait perdu est montré, le nom est retapé, l'historique est archivé d'abord (`corral repos delete`).
- Un site de documentation en plusieurs langues s'ouvre dans celle du lecteur à la première visite (l'anglais s'il ne l'a pas) ; ensuite, le menu décide. Ajouter une langue à un site existant le met maintenant à jour. Un site déjà généré reprend à la main la ligne `headTags` de [`website/docusaurus.config.ts`](https://github.com/flipova/corral/blob/main/website/docusaurus.config.ts), car ce fichier est à vous.
- Les tableaux des plugins tiennent dans la largeur de la fenêtre : les textes vont à la ligne, et dans une fenêtre étroite chaque ligne devient une carte. *Coffre et forge* 2.6 montre tout d'un coup d'œil.
- `corral env scan` : les clés que lit le code, dans tous les langages, et où ; les plugins ont la même recherche (`corral.code.usage`). *Coffre et forge* 2.5 s'en sert pour dire où sert une clé de la forge.
- Corral est un dépôt de la flotte comme les autres : la carte **Version publique de Corral**, l'alignement avec un dossier `corral/` du dossier de départ, `corral public` et `corral.publicAlign` sont retirés. `CORRAL_PUBLIC_REPO` et `CORRAL_PUBLIC_SOURCE` ne font plus rien (`corral env clean` les retire).
<!-- corral:section:end id="s06" -->

<!-- corral:section:start id="s07" type="section" title="3.4.1" order="7" after="s06" -->
## 3.4.1

- **Partir de zéro** : un espace de travail mis en place sans aucun dossier de départ, ni sur l'ordinateur ni sur une forge. Dossier, forge, organisation, dossier de départ, son dépôt privé, puis les dépôts de la flotte. `corral new-workspace`, `corral starter publish`, `corral repos pick`.
- L'accueil a deux étapes de plus : le dossier de départ sur la forge, les dépôts listés.
- Publier dit quelles clés du coffre il n'envoie pas, parce qu'aucun workflow ne les lit. Une variable lue dans un `if:` de workflow est vue, et les variables facultatives du pipeline ne sont plus signalées manquantes.
- *Coffre et forge* 2.4 : chaque clé de la forge a une ligne ; `CORRAL_RUNS_ON` n'est plus classée en trop.
- Documentation : réglages à faire, questions, notes de version ; les pages anglaises du site sont entièrement en anglais ; la référence des commandes est écrite depuis les commandes.
<!-- corral:section:end id="s07" -->

<!-- corral:section:start id="s08" type="section" title="3.4.0" order="8" after="s07" -->
## 3.4.0

- GitHub, GitHub Enterprise, GitLab, Gitea et Forgejo au même niveau : pipelines, runners, versions, coffre, conformité.
- La valeur d'un environnement sur Gitea et Forgejo : `CLE__STAGING`, `CLE__PRODUCTION`.
<!-- corral:section:end id="s08" -->

<!-- corral:section:start id="s09" type="section" title="3.3" order="9" after="s08" -->
## 3.3

- **Hotfix** : un commit urgent directement sur la branche par défaut, sans forcer.
- Une place par réglage : `corral env clean`, organisation et hôte lus dans le remote git.
- Environnements installés gardés d'un pipeline à l'autre, paquets mis à jour par canal, `ci/CI.md` avec le graphe de ses tâches.
- Version publique de Corral alignée dans les deux sens.
- `supabase-deploy` atteint la base par le pooler de session, sans IPv6.
<!-- corral:section:end id="s09" -->

<!-- corral:section:start id="s10" type="section" title="3.2" order="10" after="s09" -->
## 3.2

- Comptes de travail et organisation de chaque forge, avec les plugins *work-accounts* et *organization-studio*.
- **Sur GitHub, Publier n'envoie que les clés lues par les workflows** (3.2.16). Les copies envoyées avant restent sur la forge tant que vous ne les supprimez pas : *Coffre et forge* les montre.
- Dossiers locaux existants adoptés sans écraser de fichier.
- Préparation sûre d'une livraison : branche, pull request, contrôles, fusion, nettoyage.
- Un formulaire pour chaque `corral.*.json`, chaque clé expliquée.
- Chaque manifeste suit la version publiée, quel que soit le langage.
<!-- corral:section:end id="s10" -->

<!-- corral:section:start id="s11" type="section" title="3.0.0" order="11" after="s10" -->
## 3.0.0

- Extension VS Code seule, interface sobre et unifiée, en français et en anglais, thèmes clair et sombre.
- Gestion de flotte indépendante de la forge : GitHub, GitLab, Gitea, Forgejo, par leur API.
- Écrans Branches (liste et graphe), Versions, Pipelines, Documents (modèles du pack d'assets, zones à remplir, charte), Parcours, Sorties.
- Mise en place d'un espace de travail depuis une URL : clone du dossier de départ, de la flotte, fichier `.code-workspace`.
- Fichiers Corral séparés : dossier de départ (toute la flotte) et dépôt.
- Conformité corrigée directement : chaque fichier manquant est créé à sa place, sans édition manuelle.
- `.corral/out` : documentation consolidée (Markdown, HTML à la charte, PDF, logos), rapports, sauvegardes.
- Version publique de Corral écrite depuis le dernier commit dans le dépôt public, géré ensuite comme les autres.
- Files d'attente au lieu de verrous bloquants ; mini-terminal `corral …`.
- Onglet détachable dans une fenêtre à part ; l'icône de la barre d'activité ouvre directement la zone centrale.
- Versions : séries de tags (`v1.2.0`, `app@1.2.0`, `@org/app@1.2.0`), tags de la forge non récupérés, manifeste et versions publiées comparés.
- Le fichier `.code-workspace` suit la flotte et les dossiers ouverts dans VS Code.
- Pack d'assets local `<org>.local.assets`, avec un design neutre et des logos génériques.
- Thème de Corral (suivre VS Code, clair, sombre) et style de l'organisation tiré de son pack (`corral/theme.json`).
- `corral.env` créé dès que des valeurs sont détectables ; `corral env detect` le complète.
- Éditeur de documents : texte mis en forme, zones à remplir, schémas Mermaid avec aperçu, images, audience par bloc.
- Documentation consolidée complète : page de garde, table des matières, charte, polices et logos, en-tête et pied de page selon l'audience, numéros de page, suivi des documents.
- Les exports n'attendent plus la fermeture d'une notification.
- Plugins : système versionné et verrouillé par empreinte, processus isolé, permissions ; plugin intégré des environnements de travail (17 types de projet, Windows, macOS, Linux).
- Assistant : modèles Anthropic, Gemini et compatibles OpenAI, outils Corral, pièces jointes, skills des dépôts.
- Version publique de Corral : carte d'état en tête des Dépôts (forge, clone, à jour), création du dépôt public sur la forge au besoin.
- Dépôts : cases de sélection derrière un bouton Sélectionner, filtres Flotte, Activés, Clonés combinés avec l'état et la recherche.
- Plugins : graphe du pipeline (ci/ci.yml en nœuds reliés), dépôt public corral.plugins avec catalog.json versionné, installation d'un plugin d'un dépôt de plugins.
- Mode simple : gestion Git des dossiers ouverts, sans aucun fichier Corral dans les dépôts ; choix au premier lancement.
- Éditeur du pipeline dans le graphe : étapes, sous-workflows et leurs entrées, pistes et voies, déplacement, écriture vérifiée de ci/ci.yml.
- Publication de l'extension sur le Visual Studio Marketplace (Trusted Publishing) et Open VSX par ci/lib/vscode-marketplace.
- Plugins outils open source (GlitchTip, Sentry, Uptime Kuma, SonarQube, Woodpecker) et coffre vers les plateformes (Supabase, Cloudflare, Vercel, Netlify, Render, Fly.io, Railway, Doppler, Heroku, Expo).
- Connecteurs : étapes et aide par champ avec le lien où trouver chaque valeur.
- Langue de l'interface au choix (menu Apparence et langue, réglage corral.language).
- Modifications : Sauvegarder (git add), Commiter, Commiter et publier en un clic, type et portée de corral.work.json, branche de travail créée depuis main ; pull request avec source et destination ; retour sur main et branche marquée à supprimer après une fusion sur la forge ; Nettoyer les branches (locales et forge, plusieurs dépôts).
- Plugins graphe des versions et opérations sur les branches (menus et glisser-déposer sur le graphe), visite guidée à l'activation d'un plugin.
- Contrat ci/ci.yml : version 3 obligatoire, corral ci upgrade.
- Paquets de l'organisation sur GitHub Packages (corral deps registry, git, publish), node-install v2 avec repli sur les URL git.
- Le pack d'assets trouvé reste toujours dans l'espace de travail ; le style enregistré est relu depuis le pack.
- Plugins : retrait, boutons dans les autres écrans (coffre, dépôts, documents, versions, outils du dépôt, accueil), permissions coffre et secrets ; plugin intégré des destinations du coffre (OpenBao, Infisical, Woodpecker CI, Coolify).
- Liens « Où l'obtenir » pour chaque clé, centralisés dans data/where-to-get.json ; skills dans le dossier choisi.
- Écran Style : formulaire de l'apparence, en références au pack d'assets.
- Connecteurs : stockage S3 et WebDAV, messageries, webhooks, BookStack, Outline, Grafana Loki.
- Documents : nouvelle version proposée quand un document commité est modifié, modifications tracées dans CHANGES.md.
- Alignement des manifestes et fichiers générés écrits directement, écrasement confirmé en cas de conflit.
- Actions sur plusieurs dépôts ; référence des documents proposée selon le modèle et CORRAL_DOC_PREFIX ; une seule source de vérité pour la version.
- Fichiers `corral.*.json` créés avec toutes leurs clés et un bloc `$doc` explicatif ; clés manquantes détectées et complétées depuis l'écran Fichiers, explication à côté ; aide au survol dans l'éditeur.
- Pipelines : environnement installé conservé d'un pipeline à l'autre (node-install v5) ; l'étape `update` n'est plus exécutée deux fois et suit le canal de la version (npm-update-scoped v3) ; protect-js v2 répare les fichiers `.js`, `.mjs` et `.cjs` ; ci/CI.md écrit avec le pipeline, graphe compris.
- Contrat ci/ci.yml : étape `pentest` reconnue ; un contrat qui a un problème est quand même dessiné, le problème à côté ; les sous-workflows propres à un dépôt n'empêchent plus de générer son pipeline.
- Version publique de Corral : la publication ramène d'elle-même les fichiers et la version dans le dépôt source (piste `source`).
<!-- corral:section:end id="s11" -->
