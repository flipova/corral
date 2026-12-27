<!-- corral:section:start id="s01" type="intro" title="Réglages à faire" order="1" after="" -->
# Réglages à faire

Ce qu'il faut régler pour que Corral fonctionne, dans l'ordre, et la place de chaque chose. Rien n'est demandé deux fois : un réglage a une seule place.
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="1. Sur chaque ordinateur" order="2" after="s01" -->
## 1. Sur chaque ordinateur

| Quoi | Comment | Vérifier |
|---|---|---|
| Git, avec votre nom et votre e-mail | `git config --global user.name "…"`, `git config --global user.email "…"` | `git config --list` |
| Git connecté à la forge | https : le gestionnaire d'identifiants demande au premier clone ; ssh : votre clé sur la forge et `CORRAL_GIT_PROTOCOL=ssh` | un `git clone` qui aboutit |
| Un jeton de la forge, pour son API | accueil, **Se connecter**, ou `corral forge login` ; les droits sont dans *Les forges* | `corral forge` |
| La phrase de passe du coffre | demandée au premier usage ; **Retenir** la garde dans `~/.corral/key` | le coffre s'ouvre |

Le jeton et la connexion de git sont deux choses différentes : Corral liste et crée avec le jeton, git clone et envoie avec sa propre connexion.
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="2. Dans le dossier de départ" order="3" after="s02" -->
## 2. Dans le dossier de départ

| Fichier | Nécessaire | Ce qu'il contient | Dans git |
|---|---|---|---|
| `repos.txt` | oui | les dépôts de la flotte | oui |
| `corral.env` | souvent vide | ce que cet espace de travail règle différemment ; l'organisation et l'hôte seulement tant que le dossier n'a pas de remote git, ou s'ils en diffèrent | non |
| `corral.vault` | dès qu'il y a un secret | les valeurs, chiffrées | non |
| `corral.policy.json`, `corral.work.json`, `corral.licenses.json` | non | rôles, types de travail, licences permises | oui |
| `corral.plugins.json` | écrit par Corral | les plugins activés et leur empreinte | oui |
| `corral.vault-places.json` | Publier, *Coffre et forge* | la place choisie pour une clé du coffre : des noms, aucune valeur | oui |
| `product.organization.json`, `legal/profile.json` | pour les documents | l'organisation, le titulaire des droits | oui |

**Fichiers du projet** crée chaque `.json` avec toutes ses clés et leur explication.
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="3. Sur la forge, pour chaque dépôt" order="4" after="s03" -->
## 3. Sur la forge, pour chaque dépôt

Seul ce que lisent les **pipelines** va sur la forge. Le `ci/CI.md` d'un dépôt liste exactement ce que lit son propre pipeline. Les plus courants :

| Nom | Type | Nécessaire quand | Niveau sur GitHub |
|---|---|---|---|
| `CORRAL_RUNS_ON` | variable | les tâches tournent sur vos runners : `["self-hosted","linux","corral"]` ; le plugin *CI runners* l'écrit | dépôt |
| `CORRAL_PACKAGES_TOKEN` | secret | des paquets privés de l'organisation sont installés (`read:packages`) | dépôt, et Dependabot |
| `ORG_READ_TOKEN` | secret | `package.json` dépend de dépôts privés par git, et le contrat utilise `git-auth` (contenus : lecture) | dépôt, et Dependabot |
| `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` | secrets | le contrat utilise `supabase-deploy` | `staging` et `production` |
| `SUPABASE_PROJECT_ID` (ou le nom que passe votre contrat) | variable | idem | `staging` et `production` |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | secret, variable | le contrat utilise `cloudflare-pages` ou `cloudflare-workers` | par environnement, ou dépôt si la valeur est la même |
| `EXPO_TOKEN` | secret | un sous-workflow `expo-…` | par environnement, ou dépôt |
| `NPM_TOKEN`, `PYPI_TOKEN` | secrets | publier depuis Gitea ou Forgejo, ou sans publication de confiance | dépôt |
| `CARGO_REGISTRY_TOKEN`, `OVSX_PAT` | secrets | publier sur crates.io, sur Open VSX | dépôt |
| `CORRAL_PUSH_TOKEN` | secret | GitLab : une nouvelle version et les réparations poussent avec lui (`write_repository`) ; facultatif sur Gitea et Forgejo | les variables CI/CD du projet |

Variables facultatives du pipeline, posées sur la forge quand on les veut et jamais signalées manquantes : `CORRAL_KEEP_VERSIONS`, `CORRAL_UPDATE_TAGS`, `CORRAL_REVERIFY_TAGS`, `CORRAL_APPLY_FIXES`, `CORRAL_REGISTRY`, `CORRAL_PAGES_BRANCH`.

**Comment** : mettez les valeurs dans le coffre, puis **Publier** (ou `corral vault publish --repo <nom> --env staging`, puis `--env prod`). Corral lit les workflows et place chaque clé à son niveau.

**Réglages de la forge elle-même** (protection des branches et des tags, alertes, jeton des workflows en lecture seule, pull requests permises aux workflows, dont les réparations d'un pipeline ont besoin) : le plugin *forge-settings* montre chacun avec son état et l'applique après confirmation.
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="4. Ce qui ne va pas sur la forge" order="5" after="s04" -->
## 4. Ce qui ne va pas sur la forge

| Quoi | Sa place |
|---|---|
| Un secret que l'application lit quand elle tourne (Stripe, e-mail, captcha, une clé entre deux services) | la plateforme qui l'exécute : Supabase, Cloudflare, Vercel… **Hosting platform…** (plugin *vault-cloud*) l'y envoie depuis le coffre |
| Un réglage qui change pendant que l'application est en ligne (maintenance, fonction activée) | l'application ou sa base, pas une variable de pipeline |
| Une adresse publique, le nom d'un projet | le dépôt, ou une valeur en clair du coffre quand elle change selon l'environnement |

Une clé du coffre qu'aucun workflow ne nomme n'est pas envoyée par **Publier**, qui le dit. Sur GitHub, les versions de Corral d'avant 3.2.16 envoyaient tout le coffre : **Coffre et forge** montre ces copies comme *not read by the pipelines*. La colonne **In the code** dit où chacune est utilisée, si elle l'est.
<!-- corral:section:end id="s05" -->

<!-- corral:section:start id="s06" type="section" title="5. Dans VS Code" order="6" after="s05" -->
## 5. Dans VS Code

| Réglage | Rôle | Défaut |
|---|---|---|
| `corral.mode` | `full` (complet) ou `simple` ; vide : demandé au départ | demandé |
| `corral.starter` | dossier de `repos.txt`, quand Corral ne le trouve pas | automatique |
| `corral.language` | `auto`, `en`, `fr` | `auto` |
| `corral.theme`, `corral.style` | clair ou sombre ; style de l'organisation ou de Corral | `auto`, `organization` |
| `corral.fetchMinutes` | minutes entre deux fetch discrets de la flotte, `0` : jamais | `15` |
| `corral.vault.lockMinutes` | minutes avant que le coffre se reverrouille | `15` |
| `corral.gitPath`, `corral.githubCliPath` | où sont git et GitHub CLI | `git`, `gh` |
| `corral.forgeTypes` | logiciel d'une forge auto-hébergée, par hôte | vide |
| `corral.workspaceRoot` | un autre dossier de dépôts | vide |
| `corral.pluginsFolder`, `corral.pluginsRepository` | d'où vient la bibliothèque de plugins | automatique, la bibliothèque publique |
| `corral.pluginWindows` | tableaux des plugins dans leurs propres onglets | `true` |
| `corral.skillFolders` | autres dossiers de skills pour l'assistant | vide |
| `corral.runnerLabels`, `corral.hostedRunnerLabel`, `corral.localRunnerUnits` | routage des tâches, services des runners de cet ordinateur | `corral`, `ubuntu-latest`, vide |
| `corral.docsAssets`, `corral.docsLanguage` | apparence et langue source de la documentation | automatique, `fr` |
| `corral.auditEndpoint` | adresse https qui reçoit le journal d'audit | vide |
<!-- corral:section:end id="s06" -->

<!-- corral:section:start id="s07" type="section" title="6. Vérifier" order="7" after="s06" -->
## 6. Vérifier

```
corral forge          # connecté, en tant que qui
corral env state      # chaque clé et d'où elle vient
corral status         # les clones
corral doctor         # la conformité de chaque dépôt
corral vault          # ce que contient le coffre, noms seulement
```

Puis **Coffre et forge** (écran Coffre ou accueil) : *missing on the forge* est à publier, *not in the vault* est à remplir, le reste est à ranger.
<!-- corral:section:end id="s07" -->
