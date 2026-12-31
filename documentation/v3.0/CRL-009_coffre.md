<!-- corral:section:start id="s01" type="intro" title="Le coffre" order="1" after="" -->
# Le coffre

`corral.vault` garde l'env et les secrets de chaque dépôt, chiffrés. Le fichier est compatible dans les deux sens avec la CLI : une valeur écrite par l'une est lue par l'autre.
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="Structure" order="2" after="s01" -->
## Structure

- **Portée partagée** : les clés communes à toute la flotte.
- **Portée d'un dépôt** : ses clés propres. Pour un dépôt, une clé du dépôt l'emporte sur la même clé partagée.
- Pour chaque clé : une valeur par environnement (**dev**, **staging**, **prod**), et un drapeau **Secret** ou **En clair**. Une valeur en clair est publiée comme variable de CI, une valeur secrète comme secret (GitHub, Gitea, Forgejo) ou variable masquée (GitLab).
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="Ouvrir" order="3" after="s02" -->
## Ouvrir

La phrase de passe est cherchée dans `CORRAL_VAULT_KEY`, puis dans `~/.corral/key`, sinon demandée. Elle reste en mémoire dans la session VS Code ; le coffre se reverrouille après `corral.vault.lockMinutes` minutes (15 par défaut) ou sur **Verrouiller**. **Retenir dans ~/.corral/key** écrit la phrase dans ce fichier (mode 600), **Oublier** le supprime.
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="L'écran Coffre" order="4" after="s03" -->
## L'écran Coffre

| Action | Effet |
|---|---|
| **Ajouter une clé** | nom, environnement (ou tous), puis valeur masquée |
| Afficher | montre la valeur 20 secondes, puis la masque |
| Copier | copie la valeur dans le presse-papiers |
| Secret / En clair | change le drapeau |
| **Importer un .env** | importe les lignes d'un fichier dans la portée choisie ; les noms qui ressemblent à des secrets sont marqués Secret |
| **Ce qu'il voit** | la résolution finale pour un dépôt et un environnement, avec l'origine de chaque clé |
| **Lancer avec cet env** | ouvre un terminal VS Code dans le clone avec ces variables injectées |
| **Publier sur la forge** | envoie les entrées choisies à la CI du dépôt par l'API de sa forge (voir ci-dessous) |
| **Écrire ENVIRONMENT.md** | le document des variables du dépôt (noms, environnements, secret ou non, jamais les valeurs) |
| **Copier les lignes export** | les lignes `export CLÉ=…` pour un shell |
| Sauvegarder, Changer la phrase de passe | copie datée ; rechiffrement complet |

Chaque écriture est atomique et garde les dix dernières sauvegardes dans `.corral/out/backups/vault/`.
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="Publication selon la forge" order="5" after="s04" -->
## Publication selon la forge

La forge est celle de l'origine du clone.

| Forge | dev | staging | prod | Secrets |
|---|---|---|---|---|
| GitHub | niveau dépôt | par niveau (ci-dessous) : dépôt ou environnement `staging` | par niveau : dépôt ou environnement `production` | chiffrés avec la clé publique du niveau visé (sealed box libsodium) avant l'envoi |
| GitLab | `environment_scope` `*` | `staging` | `production` | variables masquées ; une valeur que GitLab refuse de masquer (moins de 8 caractères, espaces) est publiée non masquée, avec un avertissement |
| Gitea, Forgejo | niveau dépôt | par niveau : `CLE` ou `CLE__STAGING` | par niveau : `CLE` ou `CLE__PRODUCTION` | secrets Actions. Ces forges n'ont pas d'environnements : le pipeline généré lit d'abord la clé de l'environnement, puis la clé seule |

Une variable qui existe déjà est mise à jour. Les environnements GitHub manquants sont créés.

### Vos propres environnements

`dev`, `staging` et `prod` sont ceux d'un coffre neuf. **Coffre ▸ ⋮ ▸ Environnements…** change la liste, gardée dans `corral.env` :

```
CORRAL_ENVIRONMENTS=dev, qa, staging, eu=production-eu, prod
```

- L'ordre est celui des écrans. Chacun a sa colonne dans l'écran Coffre, dans *Coffre et forge* et dans la grille des environnements ; `--env qa` marche dans le terminal.
- Le nom sur la forge est le même, sauf `prod`, nommé `production`. `eu=production-eu` en donne un autre : ce doit être celui que le pipeline utilise, celui de `environments:` dans `ci/ci.yml` (`environments: { rc: qa }`).
- `dev` est l'ordinateur et n'a pas d'environnement sur la forge. `dev` et `prod` sont toujours là.
- Sur Gitea et Forgejo, la fin du nom suit : `CLÉ__QA`, `CLÉ__PRODUCTION_EU`.
- Un environnement retiré de la liste garde ses valeurs dans le coffre, sans les montrer ; remettez-le et elles sont là.

### Où va chaque clé

Une clé a **une seule place, décidée par qui la lit**, pas par sa valeur ni par l'environnement publié. Elle ne bouge pas quand une valeur change.

| Qui la lit | Place | GitHub | GitLab | Gitea, Forgejo |
|---|---|---|---|---|
| un job sans environnement : vérifications, installations (`ORG_READ_TOKEN`, `CORRAL_PACKAGES_TOKEN`) | **une valeur pour tout le dépôt** | secrets et variables du dépôt | portée `*` | la clé sous son nom |
| vous avez choisi l'organisation | **une valeur pour plusieurs dépôts** | secrets et variables de l'organisation | variables du groupe | secrets et variables de l'organisation |
| les livraisons seulement | **une valeur par environnement** | environnements `staging`, `production` | portée `staging`, `production` | `CLÉ__STAGING`, `CLÉ__PRODUCTION` |
| les deux, avec des valeurs différentes | **les deux** | les deux | sans objet | les deux |

GitLab nomme ses variables comme celles du shell : impossible de dire qui en lit une. Là, une même valeur partout va dans `*`, deux valeurs dans deux portées.

- **Une place, plusieurs valeurs.** Le dépôt contient une seule valeur, et le coffre en a une pour staging et une autre pour prod : Publier demande laquelle, une fois, au lieu de laisser chaque publication remplacer l'autre.
- **Votre choix passe d'abord.** Il est gardé dans `corral.vault-places.json`, dans le dossier de départ (des noms, aucune valeur), donc il vaut pour toute l'équipe. *Coffre et forge* le change aussi.
- **Pas de copie oubliée.** Quand une clé change de place, Publier propose de retirer l'ancienne copie. Seulement quand chaque place a sa valeur, et que les workflows nomment toutes les clés qu'ils prennent.
- Une valeur de `dev` ne remplace jamais celle de staging ou de prod dans le dépôt.
- **Organisation** (le groupe sur GitLab) : jamais décidée par Corral, choisie par vous, dans *Coffre et forge* (changer sa place) ou dans Publier. Le choix vaut pour tous les dépôts, pour une clé de la portée **partagée** ; un dépôt qui a sa propre valeur la garde. Sur GitHub, chaque dépôt qui publie la clé est ajouté aux dépôts choisis ; sur GitLab, Gitea et Forgejo, tous les dépôts du groupe ou de l'organisation la lisent.
- **Pas encore de plan payant ?** GitHub ne donne les clés de l'organisation à un dépôt privé que sur un plan payant. Choisissez-la quand même : la clé reste au dépôt, la ligne dit pourquoi, et la première publication après le changement de plan la déplace. Seul un propriétaire de l'organisation peut lire le plan.
- **Dependabot** (GitHub) : en plus, les secrets que nomme `.github/dependabot.yml` et les jetons avec lesquels les vérifications installent les dépendances, jamais une clé de livraison, car Dependabot ne lit pas ceux d'Actions.

La liste de Publier est rangée par place et donne la raison de chacune. Une clé lue par le pipeline mais absente du coffre est signalée (`corral vault set <CLÉ>`).

### Ce que Publier n'envoie pas

Sur GitHub, une clé du coffre qu'aucun workflow ne nomme n'est pas envoyée, et Publier dit lesquelles. Une clé que l'application lit quand elle tourne va sur la plateforme qui l'exécute (plugin *vault-cloud*), pas sur la forge.

### Coffre et forge : comparer et ranger

**Le modèle du coffre décide.** `corral.vault-template.json`, dans le dossier de départ, dit tout d'une clé sauf sa valeur : qui en a besoin, où elle va sur la forge, et les exceptions. Le coffre a les valeurs. La forge reçoit exactement cela. Rien n'est deviné : dès qu'une clé du modèle a une `place`, les pipelines ne sont plus lus pour choisir, pour **Publier** non plus, et `corral.vault-places.json` ne compte plus.

| Champ d'une clé | Sens |
|---|---|
| `place` | `repository` (une valeur que tous les jobs lisent), `environment` (une par environnement, pour les livraisons), `both` (les deux), `organization` (clés partagées), `vault` (jamais sur la forge) |
| `from` | l'environnement dont le dépôt reçoit la valeur, quand elles diffèrent |
| `repos`, `dependabot` | d'une clé partagée : les dépôts qui la reçoivent ; ceux où Dependabot la reçoit aussi |
| `optional` | rien à signaler quand elle n'a pas de valeur |

`keep`, en haut du fichier, liste les **exceptions** : des noms (`CORRAL_RUNS_ON`, `*_VERSION`) posés sur la forge, jamais envoyés ni supprimés.

**Coffre et forge** (plugin *vault-drift* 6.0, qui comprend désormais *Modèle de coffre* ; écran Coffre, à côté de Publier, ou accueil) s'ouvre sur tous les dépôts : ce qui manque au coffre, par environnement. Un dépôt ouvert a une ligne par clé : sa valeur dans le coffre, son état à chaque place de la forge. Le flow de release fait la même lecture : ce qui est en place ici n'est jamais demandé avant une release ; un coffre resté fermé l'arrête, et n'est jamais pris pour un coffre vide.

- **Complete the template** (compléter le modèle) lit `ENVIRONMENT.md` et `ci/ci.yml`, ajoute les clés qu'ils demandent, leur donne une place et les déclare dans le coffre, à remplir.
- **Fill** (remplir) prend une valeur saisie, ou copie celle de la même clé ailleurs ; **Copy into the selection** le fait pour plusieurs lignes. **Can stay empty** ne demande plus une clé.
- **Indéfinie volontairement** : une clé peut ne pas avoir de valeur dans un environnement, par choix. Le tiret de sa case dans l'écran Coffre le dit (ou `corral vault undefined CLÉ --env prod`) ; c'est gardé dans le coffre, et ni *Coffre et forge*, ni Publier, ni une release ne la demandent plus. Une copie restée là sur la forge n'est alors plus à sa place. Une valeur donnée plus tard retire la marque.

- **Bring to the template** envoie ce qui manque ou diffère, renvoie les secrets (une forge ne permet pas de les comparer), puis supprime ce qui est mal placé ou absent du modèle. Une seule confirmation nomme tout, et dit quelles valeurs n'existent nulle part ailleurs.
- **Rebuild everything** supprime tout sauf les exceptions, puis renvoie tout depuis le coffre. Le nom du dépôt se tape d'abord.
- Une clé sans valeur dans le coffre est laissée telle quelle, copies comprises : **Fill** la remplit. Une clé à garder : **Add to the template**, ou **Add to the exceptions**.
- Un modèle sans places : **Write the places** les écrit une fois d'après les pipelines, à relire et corriger.

### Avec le plugin Forge GitHub

Avec le plugin **Forge GitHub** activé, le bouton **Publier** passe par la CLI GitHub (`gh`), avec les mêmes niveaux ; sans lui, Corral publie par l'API. Le plugin ajoute **Sur GitHub…** (toutes les variables et tous les secrets du dépôt, à chaque niveau, comparés au coffre), **Ranger GitHub** (supprime, après votre choix, ce que ni le coffre ni le pipeline ne connaissent) et les commandes `set` et `delete` pour modifier ou supprimer une entrée distante.
<!-- corral:section:end id="s05" -->

<!-- corral:section:start id="s06" type="section" title="Emporter le coffre sur un autre ordinateur" order="6" after="s05" -->
## Emporter le coffre sur un autre ordinateur

**Exporter dans un fichier protégé** (écran Coffre, menu ⋯, ou `corral vault export-file`) écrit tout le coffre dans un seul fichier `.corral-vault`, scellé par un **mot de passe choisi à ce moment-là** (12 caractères ou plus, demandé deux fois), pas par la phrase de passe du coffre. Le sceau est celui du coffre (scrypt, puis AES-256-GCM authentifié) : sans le mot de passe rien n'est lisible, et un fichier modifié en route est refusé. Corral refuse de l'écrire dans un dépôt, où il pourrait être commité.

**Importer un .env** ouvre la liste de ses clés : cochez les environnements de tout le fichier, puis changez-les pour une clé si besoin. Ce qui est déjà dans le coffre est signalé, et peut être gardé. Le nom du fichier aide (`.env.production` coche `prod`) ; s'il ne dit rien, rien n'est coché : une valeur ne va jamais dans `dev` sans le dire. En commande, `--env` accepte plusieurs environnements (`staging,prod`) ou `all` ; sans lui, ils sont demandés.

**Importer un fichier protégé** (même menu, écran Coffre vide d'un nouvel ordinateur, ou `corral vault import-file`) demande le mot de passe de l'export, puis quoi faire d'un coffre déjà là :

| Choix | Ce qui se passe |
|---|---|
| Fusionner, garder mes valeurs (`--mode keep`, par défaut) | ce qui manque vient du fichier ; une valeur déjà là reste |
| Fusionner, prendre les valeurs du fichier (`--mode theirs`) | le fichier l'emporte quand les deux ont une valeur |
| Remplacer le coffre par le fichier (`--mode replace`) | le coffre devient l'export ; l'actuel est gardé dans `.corral/out/backups/vault` |

Sur un ordinateur sans coffre, l'export devient son coffre, sous une phrase de passe choisie là. Donnez le mot de passe par un autre moyen que le fichier (un appel, un gestionnaire de mots de passe), et supprimez le fichier une fois importé.
<!-- corral:section:end id="s06" -->

<!-- corral:section:start id="s07" type="section" title="En commandes" order="7" after="s06" -->
## En commandes

```
corral vault                      # état et inventaire (noms seulement)
corral vault init
corral vault set API_KEY --repo flipova.api --env prod
corral vault set SUPABASE_URL --shared --env all --plain
corral vault get API_KEY --repo flipova.api --env prod --reveal
corral vault resolve --repo flipova.api --env staging
corral vault import .env.local --repo flipova.api --env dev
corral vault import cles.env --repo flipova.api --env staging,prod --keep
corral vault run --env dev --repo flipova.api -- npm run dev
corral vault publish --repo flipova.api --env prod
corral vault doc --repo flipova.api
corral vault backup | rekey | lock
corral vault key-status | key-set | key-unset
```
<!-- corral:section:end id="s07" -->

<!-- corral:section:start id="s08" type="section" title="Format (pour référence)" order="8" after="s07" -->
## Format (pour référence)

Enveloppe JSON `{v:1, alg:"aes-256-gcm", kdf:"scrypt", salt, iv, tag, data}` en base64 ; clé `scrypt(phrase, salt, 32)` aux paramètres par défaut. Contenu : `{v:2, shared:{CLÉ:entrée}, repos:{dépôt:{CLÉ:entrée}}}`, entrée `{secret, dev?, staging?, prod?, value?}` (`value` vaut pour tous les environnements).
<!-- corral:section:end id="s08" -->
