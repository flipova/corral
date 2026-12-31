<!-- corral:section:start id="s01" type="intro" title="Plugins" order="1" after="" -->
# Plugins

Les plugins ajoutent des commandes à Corral par son API. L'écran **Plugins** (groupe Outils) les liste, les active et lance leurs commandes ; le terminal fait de même (`corral plugin …`).
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="Où ils vivent" order="2" after="s01" -->
## Où ils vivent

| Origine | Dossier | Partage |
|---|---|---|
| Intégré | livré avec l'extension | toute installation |
| Dossier de départ | `plugins/<id>/` du dossier de départ | versionné avec lui : toute la flotte a les mêmes plugins |

Un plugin du dossier de départ qui porte l'identifiant d'un plugin intégré le remplace (pour l'adapter sans attendre une version de l'extension).
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="Reproductible : `corral.plugins.json`" order="3" after="s02" -->
## Reproductible : `corral.plugins.json`

Le fichier `corral.plugins.json` du dossier de départ (à commiter) note, pour chaque plugin, s'il est activé, sa version, d'où il vient (dépôt Git et commit, ou dossier) et le **SHA-256 de ses fichiers**. Un plugin dont les fichiers ont changé depuis son approbation ne tourne plus : il apparaît « fichiers modifiés : à approuver ». La flotte lance donc les mêmes plugins partout, ou aucun.
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="Permissions" order="4" after="s03" -->
## Permissions

Le manifeste déclare ce dont le plugin a besoin ; Corral les montre avant l'activation et les vérifie à chaque appel :

| Permission | Ce qu'elle permet |
|---|---|
| `process` | lancer des programmes, ouvrir un terminal VS Code |
| `network` | lire du JSON sur le réseau (https seulement) |
| `files` | lire et écrire des fichiers de l'espace de travail (chaque écriture est confirmée) |
| `corral` | lancer des commandes corral |
| `connectors` | utiliser les connecteurs de la flotte |
| `vault` | lire des valeurs du coffre (demandé à l'utilisateur à chaque fois, avec la liste des clés) |
| `secrets` | garder ses propres secrets dans VS Code |
| `terminals` | lire les terminaux ouverts dans VS Code et y taper ; depuis un téléphone, après un accord donné sur l'ordinateur, une fois par téléphone |

Chaque commande tourne dans **son propre processus**, avec une limite de temps : un plugin qui plante ou boucle n'arrête pas VS Code. Un plugin reste du code Node exécuté sur l'ordinateur : n'activez que des plugins de confiance.
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="Écrire un plugin" order="5" after="s04" -->
## Écrire un plugin

**Nouveau plugin** (ou `corral plugin new mon-plugin`) écrit `plugins/mon-plugin/` avec :

```json
{
  "id": "mon-plugin",
  "name": "Mon plugin",
  "version": "0.1.0",
  "main": "index.cjs",
  "engines": { "corral": ">=3.0.0" },
  "permissions": [],
  "contributes": { "commands": [{ "id": "hello", "title": "Dire bonjour", "args": [{ "id": "who", "label": "À qui", "type": "text" }] }] },
  "l10n": { "fr": { "name": "Mon plugin", "commands": { "hello": { "title": "Dire bonjour" } } } }
}
```

```js
module.exports = {
  async hello({ who }, corral) {
    const repos = await corral.fleet();
    corral.out('Bonjour ' + (who || 'l’équipe'), 'ok');
    return { rows: repos.map(r => ({ name: r.name, detail: r.cloned ? 'cloné' : 'non cloné', state: r.cloned ? 'ok' : 'warn' })) };
  },
};
```

L'API `corral` : `out(texte, ton)`, `show(vue)` (la vue telle qu'elle est connue jusqu'ici, pendant que la commande continue : elle s'ouvre tout de suite, et ce que la commande renvoie la remplace), `fleet()`, `env(clé)` (jamais un secret), `os`, `pick(éléments, options)`, `input(question)`, `confirm(message, détail)`, `exec(programme, arguments, options)`, `terminal(nom, lignes)`, `fetchJson(url)`, `readFile(chemin)`, `list(dossier)`, `ci(dépôt)` (le contrat `ci/ci.yml` lu et vérifié par Corral, permission `files`), `writeFile(chemin, texte)`, `run(ligne corral)`, `storage.get(clé)`, `storage.set(clé, valeur)`, `secrets.get(clé)`, `secrets.set(clé, valeur)`, `vault.resolve(dépôt, env, raison)`, `vault.environments()` (ceux du coffre, `[{ id, forge }]`), `connector(id, action, arguments)`, `fetchRaw(url, { method, headers, body })`, `whereToGet(section, clé)`, `offerLink(url, libellé)`. Une commande renvoie `{ rows: [{ name, detail, state, status }] }` pour afficher un tableau, ou `{ view: { kind: 'graph', title, nodes, edges, groups } }` pour ouvrir une vue graphe (nœuds déplaçables, fils, détail au clic). Dans un graphe, un nœud peut porter un `state` (`ok` : une coche verte, `run`, `wait`, `bad`) et la vue un `next` (`{ command, args, in }` : rappelée après `in` secondes tant que la vue est ouverte, sa réponse prend la place de la vue), quand `corral.features` contient `graph-live`.

Le modèle du coffre et la forge : `vault.keep(noms, { on, why })`, `vault.expect(dépôt, entrées)` et `vault.describe()` écrivent les exceptions, de nouvelles clés et les places manquantes dans `corral.vault-template.json`, après une confirmation. `forge.check(dépôt, { maxAge })` rend le modèle, le coffre et la forge côte à côte, sans aucune valeur. `forge.apply(dépôt, { keys, reset })` remet la forge au modèle après une seule confirmation ; `reset` supprime d'abord tout sauf les exceptions, une fois le nom du dépôt tapé.
<!-- corral:section:end id="s05" -->

<!-- corral:section:start id="s06" type="section" title="Boutons dans les écrans" order="6" after="s05" -->
## Boutons dans les écrans

Tout ce qu'un plugin ajoute porte un badge à son nom (bouton, entrée de menu, ligne, vue, résultat), pour savoir d'où il vient.

Un plugin peut ajouter des boutons ailleurs que dans l'écran Plugins, par `contributes.actions` : `{ "id": "vault-export", "slot": "vault.publish", "command": "export", "title": "Autre destination…" }`. L'écran donne à la commande ce qu'il sait ; seuls les autres arguments sont demandés.

| Emplacement | Où | Arguments donnés |
|---|---|---|
| `vault.publish` | Coffre, à côté de Publier | `repo`, `env` |
| `fleet` | Dépôts, menu de la barre | `names` (les dépôts cochés) |
| `repo.tools` | Outils du dépôt | `repo` |
| `repo.ci` | Pipelines, onglet Contrat et pipeline (et onglet Exécutions avec `placement: 'runs'`) | `repo` |
| `branches.commit` | Branches, graphe : menu d'un commit | `repo`, `sha`, `ref` |
| `branches.ref` | Branches, graphe : menu d'une branche | `repo`, `ref` |
| `branches.drop` | Branches, graphe : une branche glissée sur une autre | `repo`, `source`, `target` |
| `docs` | Documents, barre | `repo`, `version` |
| `releases` | Versions, en-tête | `repo`, `tag` |
| `security` | Sécurité, carte Protection | `repo` |
| `home` | Accueil, actions rapides | |
<!-- corral:section:end id="s06" -->

<!-- corral:section:start id="s07" type="section" title="Retirer un plugin" order="7" after="s06" -->
## Retirer un plugin

Un plugin du dossier de départ se retire (icône corbeille, ou `corral plugin remove <id>`) : son dossier part dans les sauvegardes de Corral (`.corral/out/backups/plugins/`), il quitte `corral.plugins.json` ; commitez le changement. Un plugin intégré ne se retire pas : il se désactive.

**Installer** prend un plugin d'un dépôt Git (clone, commit noté ; pour un dépôt de plugins, `<url>#plugins/<id>` ou un choix dans son `catalog.json`) ou d'un dossier, dans `plugins/` (à commiter), désactivé jusqu'à son approbation.
<!-- corral:section:end id="s07" -->

<!-- corral:section:start id="s08" type="section" title="Dépôt public des plugins" order="8" after="s07" -->
## Dépôt public des plugins

**Publier les plugins** (écran Plugins, ou `corral plugin publish`) écrit tous les plugins, intégrés et du dossier de départ, dans le dépôt public `corral.plugins` (`CORRAL_PLUGINS_REPO` dans corral.env) :

- chaque plugin dans `plugins/<id>/`, tel quel ;
- `catalog.json` : identifiant, nom, version, permissions, emplacements, SHA-256 des fichiers et historique des versions ;
- un tableau des plugins dans `README.md`, entre deux marqueurs (le reste du fichier vous appartient).

La carte **Dépôt public des plugins** dit si le dépôt existe sur la forge, s'il est cloné, ce qui reste à écrire et quelles versions ne sont pas encore publiées. Le bouton fait ce qui manque : création du dépôt public sur la forge (après confirmation), ajout à `repos.txt`, clone, écriture. Un plugin du dossier de départ dont les fichiers ont changé sans nouvelle version voit sa version de correctif montée, si vous l'acceptez ; pour un plugin intégré, Corral le signale. Rien n'est commité : le dépôt se relit et se publie comme les autres dépôts de la flotte.
<!-- corral:section:end id="s08" -->

<!-- corral:section:start id="s09" type="section" title="Plugin intégré : graphe du pipeline" order="9" after="s08" -->
## Plugin intégré : graphe du pipeline

`ci-graph` affiche `ci/ci.yml` d'un dépôt en nœuds reliés, dans l'esprit de Node-RED, et le modifie :

- **Lecture** : le déclencheur, chaque piste (elles s'enchaînent), les voies parallèles d'une piste, chaque étape dans son ordre, le job de sécurité à côté des contrôles, la livraison qui attend les deux, puis le site de documentation. Les étapes sautées sont en pointillés ; ◆ marque une étape propre à une voie.
- **Une étape** (clic) : comment elle s'exécute (commande, script du dépôt, sous-workflow du registre, sautée), et pour un sous-workflow, le choix dans le registre `ci/lib` avec ses **entrées** attendues, leur description et un exemple, et ce qu'il faut préparer ; bloquante ou non ; commande de réparation ; pour une voie, « seulement pour cette voie ».
- **Un cadre** (clic sur son titre) : ajouter une étape (les étapes possibles à cet endroit), diviser une piste en voies parallèles, ajouter ou retirer une voie, retirer une piste. **Ajouter une piste** est dans la barre.
- **Déplacer** : glisser un nœud le range où l'on veut (position gardée par dépôt) ; glisser un contrôle dans un autre cadre le déplace vers cette piste ou cette voie. Suppr retire l'étape choisie, Ctrl+Z annule.
- **Écrire ci/ci.yml** : Corral vérifie chaque changement (les problèmes s'affichent en haut, l'écriture reste bloquée tant qu'il y en a), montre le changement et demande avant d'écrire. Le fichier est écrit en version 3 ; ses commentaires sont remplacés par l'en-tête standard. Générez ensuite le pipeline.

Un contrat en version 1 ou 2 n'est plus lu : le graphe propose **Passer en version 3** (ou `corral ci upgrade`), qui garde les étapes et fait de ses pistes les voies parallèles d'une piste. Le bouton **Vue graphe** est dans Pipelines, onglet Contrat et pipeline, et **Graphe du pipeline** dans Outils du dépôt.
<!-- corral:section:end id="s09" -->

<!-- corral:section:start id="s10" type="section" title="Plugin intégré : forge GitHub" order="10" after="s09" -->
## Plugin intégré : forge GitHub

`github-forge` (permissions `process`, `vault`) publie le coffre sur GitHub par la CLI GitHub, chaque entrée à son niveau : dépôt, environnement, organisation (là où GitHub le permet) et Dependabot (voir la page Coffre). Activé, il prend le bouton **Publier** de l'écran Coffre pour GitHub ; ses boutons **Sur GitHub…** et **Ranger GitHub** listent les variables et secrets distants comparés au coffre et suppriment ceux qui ne servent plus. Les commandes `set` et `delete` modifient ou suppriment une entrée ; un secret passe à `gh` par l'entrée standard, jamais en argument. Pour un plugin, `corral.vault.plan(repo, env)` donne les entrées avec leur niveau, `corral.vault.keys(repo)` les noms du coffre sans valeurs, et `corral.exec(program, args, { input })` passe une valeur sur l'entrée standard.
<!-- corral:section:end id="s10" -->

<!-- corral:section:start id="s11" type="section" title="Plugin intégré : graphe des versions" order="11" after="s10" -->
## Plugin intégré : graphe des versions

`release-graph` ajoute **Vue graphe** dans Versions : les versions d'un dépôt en graphe, une voie par canal (stable, rc, beta, alpha), un lien vers la version suivante de son canal et d'une préversion vers la version stable qu'elle est devenue. Un clic montre la date, l'auteur et les commits depuis la version précédente.

`release-flow` (permissions `process`, `files`) ajoute **Flow de l’écosystème** dans Versions et **Flow de release** dans Dépôts : les dépôts liés de `repos.deps.txt` en flow, une colonne par vague, un fil par dépendance directe (une dépendance déjà impliquée par une autre n’est pas tracée) ; les fils qui sautent une vague passent par un emplacement libre réservé, jamais sur une carte. Chaque dépôt montre sa dernière version, les commits depuis et la prochaine version conseillée, ou « rien de nouveau » ; un clic ouvre son dépôt sur la forge ou le publie seul. Les flèches vont dans le sens du flow. **Canal et version** choisit le canal (latest, rc, beta, alpha) et le type de version (conseillé par dépôt, patch, minor, major, next) comme pour les releases de Corral, et chaque nœud montre la version que le pipeline calculera. **Publier l’écosystème** lance `release.yml` de chaque dépôt vague par vague avec ce canal et ce type, attend que la vague soit livrée (le run sur le nouveau tag) avant la suivante, s’arrête sur un pipeline en échec et reprend où il s’est arrêté. Pour un plugin, `corral.ecosystem()` donne la carte de l’écosystème (nœuds, vagues, dépendants, dossier local) et `corral.release(repo)` ce qu’un dépôt publierait (dernière version, commits, bump, versions suivantes). Une vue `graph` peut porter `pos` (positions des nœuds), `via` (emplacements traversés par un fil), `actions` (boutons de l’en-tête) et des `actions` par nœud ; une action peut demander des `fields` (listes, texte) avant de s’exécuter.

`forge-settings` (permission `process`) ajoute **Réglages de la forge** dans la carte Protection de l’écran Sécurité, et dans le menu de Dépôts pour la flotte : ce que la conformité ne voit pas dans les fichiers, vérifié et appliqué sur la forge. Sur GitHub : une règle sur la branche par défaut (pull request, approbations), les tags de version protégés, les alertes et mises à jour Dependabot, la détection de secrets et la protection des pushs, le signalement privé de vulnérabilités, le jeton des workflows (lecture seule, peut ouvrir des pull requests), les réglages de fusion, le wiki, la description et les sujets. Sur GitLab : branche par défaut protégée, approbations, tags protégés, pipeline et fils résolus avant fusion. Chaque changement est confirmé ; `FORGE_POLICY_APPROVALS` et `FORGE_POLICY_SKIP` (corral.env) ajustent la politique.

`workflow-runs` (permission `process`) ajoute **Runs sur la forge** dans Pipelines et Outils d’un dépôt, et dans le menu de Dépôts. Un tableau des runs du dépôt (résultat, workflow, branche, événement, début, durée) avec recherche, filtre (résultat, workflow, branche, nombre) et sélection : relancer (ou seulement les jobs en échec), annuler, supprimer, un par un ou en lot. **Nettoyer** supprime en masse les runs terminés en échec, annulés ou plus vieux que N jours (le dernier run de chaque workflow est gardé) ; un run en cours n’est jamais supprimé et chaque suppression est confirmée avec le nombre de runs. Depuis Dépôts, le tableau de la flotte donne le dernier run, les échecs et les runs en cours de chaque dépôt, et nettoie plusieurs dépôts à la fois. **Workflows** liste les workflows pour les lancer, les activer ou les désactiver. GitHub par `gh`, GitLab par `glab`, d’après l’origine de chaque dépôt.

`workflow-files` (permissions `process`, `forge`) ajoute **Fichiers de workflow** dans Pipelines : les fichiers de workflow de la branche par défaut face à ce que la forge a enregistré, avec le nombre de runs de chacun. Il signale un fichier que la forge ne lit pas, un workflow présent sur une autre branche seulement, et un workflow dont le fichier a disparu mais que ses runs gardent dans la liste. **Supprimer** retire les fichiers choisis, par une pull request ou par un commit sur la branche par défaut, et leurs runs si on le demande ; **Retirer les workflows sans fichier** supprime leurs runs, ce qui les ôte de la liste. La confirmation donne la liste exacte et prévient quand un fichier est appelé par un autre ou écrit par Corral ; un run en cours n’est jamais supprimé. GitHub, GitLab, Gitea et Forgejo.

Une vue `table` (`{ view: { kind: 'table', title, columns, rows, actions, select } }`) s’affiche comme la vue graphe, en plein écran, toujours dans la largeur de la fenêtre (une colonne prend un `width`, sa part de la ligne ; une cellule `{ text, sub, tone, mono }` une seconde ligne ; `group` un titre par valeur d’une facette) : chaque ligne a un `id`, des `cells`, un `tone` (ok, bad, warn, run), une `url` et des `actions` ; une action de l’en-tête avec `selection: true` reçoit les `ids` des lignes choisies, `danger` et `confirm` (où `{n}` devient le nombre) demandent une confirmation, `fields` des valeurs. La réponse de l’action remplace le tableau sur place.

Une action avec `inline: true` et un seul champ de type `select` s'affiche en liste dans la barre (le dépôt dont parle la vue, par exemple) : choisir lance la commande tout de suite, avec la valeur sous l'`id` du champ. Un Corral plus ancien montre un bouton qui ouvre la même liste.

Des lignes qui se réordonnent à la main : `reorder: { command, place }` dans la vue, `move: '<clé>'` sur les lignes (celles d'une même clé bougent ensemble), `held: '<raison>'` sur celles qui gardent leur place, et que les suivantes ne peuvent pas dépasser. Chacune reçoit une poignée (souris, doigt, flèches du clavier) et un bouton **En premier** ; `place` nomme la colonne qui montre son numéro. Rien n'est envoyé avant **Appliquer** : la commande reçoit alors `order`, les clés de la première à la dernière, séparées par des virgules, et sa réponse remplace la vue. `labels: false` retire le nom des colonnes quand les lignes s'affichent en cartes.
<!-- corral:section:end id="s11" -->

<!-- corral:section:start id="s12" type="section" title="Plugin intégré : opérations sur les branches" order="12" after="s11" -->
## Plugin intégré : opérations sur les branches

`branch-ops` agit sur le graphe des branches (Branches, onglet Graphe) : menu d'un commit, menu d'une branche, et une branche glissée sur une autre pour la fusionner. Il ajoute les emplacements `branches.commit`, `branches.ref` et `branches.drop`, que d'autres plugins peuvent aussi utiliser.
<!-- corral:section:end id="s12" -->

<!-- corral:section:start id="s13" type="section" title="Visite à l'activation" order="13" after="s12" -->
## Visite à l'activation

Quand un plugin est activé, Corral montre où il a ajouté quelque chose : une carte en bas à droite passe d'un endroit à l'autre (Suivant, Retour, Terminé) et le bouton du plugin est mis en évidence quand l'écran l'affiche.
<!-- corral:section:end id="s13" -->

<!-- corral:section:start id="s14" type="section" title="Plugin intégré : outils open source" order="14" after="s13" -->
## Plugin intégré : outils open source

`oss-tools` lit, pour un dépôt (Outils du dépôt) ou les dépôts sélectionnés (menu des Dépôts) : les erreurs ouvertes de **GlitchTip** ou **Sentry**, la disponibilité dans une page de statut **Uptime Kuma**, le quality gate et les mesures de **SonarQube**, le dernier pipeline de **Woodpecker CI**. Il déclare aussi une version dans GlitchTip ou Sentry (écran Versions). Chaque outil se configure une fois (adresse, noms avec `{repo}`, jeton gardé par VS Code, lien vers l'endroit où le créer) et se teste sur un dépôt de la flotte. Un outil qui ne répond pas est signalé sur sa ligne, sans arrêter les autres.
<!-- corral:section:end id="s14" -->

<!-- corral:section:start id="s15" type="section" title="Plugin intégré : coffre vers les plateformes" order="15" after="s14" -->
## Plugin intégré : coffre vers les plateformes

`vault-cloud` ajoute **Plateforme d'hébergement…** à côté de Publier, dans l'écran Coffre :

| Plateforme | Par | Où vont les valeurs |
|---|---|---|
| Supabase | API de gestion | secrets des Edge Functions (Supabase refuse les noms en `SUPABASE_`) |
| Cloudflare Workers, Pages | API | secrets du Worker ; variables de production ou de préversion |
| Vercel, Netlify | API | variables de production, préversion ou développement |
| Render, Heroku | API | variables du service ; config vars de l'app |
| Fly.io, Railway | API GraphQL | secrets de l'app ; variables de l'environnement et du service |
| Doppler | API | secrets de la config (dev, stg, prd) |
| Expo (EAS) | CLI `eas env:push`, installé s'il manque | variables de production, preview ou development |

Les identifiants sont demandés une fois par plateforme et par dépôt (`{repo}` et `{env}` remplacés), avec le lien vers l'endroit où les trouver ; les jetons restent dans VS Code ; les valeurs ne quittent le coffre qu'après votre accord, à chaque envoi. Avec Expo, elles passent par un fichier `.env` temporaire lisible par vous seul, supprimé aussitôt : jamais sur une ligne de commande.
<!-- corral:section:end id="s15" -->

<!-- corral:section:start id="s16" type="section" title="Connecteurs" order="16" after="s15" -->
## Connecteurs

L'onglet **Connecteurs** de l'écran Plugins réunit les outils open source, auto-hébergés ou en ligne, où Corral envoie ce qu'il produit :

| Catégorie | Outils | Ce que Corral y envoie |
|---|---|---|
| Forge | GitHub, GitLab, Gitea, Forgejo | réglée dans Intégrations |
| Stockage | compatible S3 (MinIO, Garage, SeaweedFS, Ceph, AWS S3, Cloudflare R2, Scaleway, OVHcloud, Backblaze B2), WebDAV (Nextcloud, ownCloud, Seafile) | la documentation consolidée, les rapports |
| Messages | Mattermost, Rocket.Chat, Slack, Discord, Microsoft Teams, Matrix | un message |
| Automatisation | webhook (n8n, Node-RED, Activepieces, Huginn…), signé si un secret est donné | un évènement JSON |
| Documentation | BookStack, Outline | la documentation consolidée d'un dépôt, comme page |
| Journaux | Grafana Loki | l'historique de Corral |

Chaque connecteur se configure dans un formulaire détaillé : les étapes à suivre, et pour chaque champ ce qu'il faut y mettre et un lien vers l'endroit où le trouver (tout est dans `data/where-to-get.json`, un seul fichier à tenir à jour). Il se **teste** avant usage. Les réglages sont dans `corral.connectors.json` du dossier de départ (à commiter : toute la flotte utilise les mêmes endroits) ; mots de passe, clés et jetons restent dans le stockage secret de VS Code. Un plugin s'en sert par `corral.connector(id, action, arguments)`, avec la permission `connectors`. Les outils branchés par un plugin (GlitchTip ou Sentry, Uptime Kuma, SonarQube, Woodpecker CI, OpenBao, Infisical, Coolify, Supabase, Cloudflare, Vercel, Netlify, Expo…) sont listés avec leur plugin : un bouton l'active, puis le configure.
<!-- corral:section:end id="s16" -->

<!-- corral:section:start id="s17" type="section" title="Plugin intégré : destinations du coffre" order="17" after="s16" -->
## Plugin intégré : destinations du coffre

`vault-targets` ajoute **Autre destination…** à côté de Publier, dans l'écran Coffre : les valeurs d'un dépôt et d'un environnement partent vers OpenBao ou HashiCorp Vault (un secret KV v2, `corral/{repo}/{env}`), Infisical (un secret par clé, dans l'environnement du projet), Woodpecker CI (secrets du dépôt) ou Coolify (variables d'une application). Les réglages sont demandés la première fois, le jeton reste dans VS Code, et les valeurs ne quittent le coffre qu'après votre accord, à chaque envoi.
<!-- corral:section:end id="s17" -->

<!-- corral:section:start id="s18" type="section" title="Plugin intégré : environnements de travail" order="18" after="s17" -->
## Plugin intégré : environnements de travail

`devenv` vérifie et installe ce dont un type de projet a besoin sur l'ordinateur, pour le système détecté :

| Commande | Ce qu'elle fait |
|---|---|
| Vérifier un environnement | chaque outil : installé ou non, sa version, la dernière (endoflife.date), la commande d'installation ici |
| Mettre en place un environnement | les commandes d'installation de ce qui manque, montrées, confirmées, puis tapées dans un terminal VS Code que vous suivez |
| Détecter les types de projet de la flotte | d'après les fichiers de chaque dépôt cloné |
| Types de projet pris en charge | et leurs outils |

Types de projet : Web et Node.js, React Native, Expo, Python, Java, Android, C et C++, Go, Rust, .NET, PHP, Ruby, Flutter, conteneurs, Deno, Bun, Swift. Windows passe par winget, macOS par Homebrew, Linux par apt, dnf ou pacman ; un outil sans commande pour le système (Xcode, Android Studio sous Linux…) donne la page où le prendre. Les outils propres à un système (Xcode, CocoaPods, Watchman) n'apparaissent que sur lui.
<!-- corral:section:end id="s18" -->

<!-- corral:section:start id="s19" type="section" title="Comptes de travail et organisation" order="19" after="s18" -->
## Comptes de travail et organisation

**Work Accounts** ajoute des profils pour l'espace de noms principal, ou pour un dépôt cloné sur une autre forge configurée. Les jetons vivent dans le stockage secret de VS Code, vérifiés contre l'adresse exacte de l'API et l'identité. Activer un profil change l'authentification de Corral pour cet hôte et cet espace de noms seulement ; les CLI externes et git restent indépendants. Les actions Git d'un profil posent l'identité des commits du dépôt, la rendent, ou font une vérification, un fetch ou un envoi https sous ce profil, jamais forcé. Aucun changement de compte automatique quand une limite de débit est atteinte.

**Organization Studio** liste les membres visibles d'une organisation ou d'un groupe, ses équipes ou sous-groupes, et le travail ouvert assigné, dans huit dépôts au plus. Un changement de membre est confirmé et suit les droits de la forge.
<!-- corral:section:end id="s19" -->
