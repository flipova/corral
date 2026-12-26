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

### GitHub : un niveau par entrée, sans mélange

Corral lit les workflows et `.github/dependabot.yml` du dépôt et place chaque entrée à son niveau :

| Niveau | Ce qui y va | Pourquoi |
|---|---|---|
| Dépôt | une clé lue par un job sans `environment:` (vérification, installation : `ORG_READ_TOKEN`, `CORRAL_PACKAGES_TOKEN`, `CORRAL_RUNS_ON`), ou une valeur identique dans tous les environnements | ces jobs ne voient pas les secrets d'environnement |
| Environnement (`staging`, `production`) | une clé lue seulement par les livraisons, ou dont la valeur change d'un environnement à l'autre | seuls les jobs qui déclarent l'environnement la lisent |
| Organisation | sur demande, ce dépôt ajouté aux dépôts choisis | proposé seulement là où GitHub le permet : dépôt public, ou plan payant (sur un plan gratuit, les secrets et variables d'organisation n'atteignent pas les dépôts privés) |
| Dependabot | en plus, les secrets que nomme `.github/dependabot.yml` (registres privés) | Dependabot a son propre stockage et ne lit pas les secrets Actions |

La liste montre le niveau proposé et sa raison ; une seconde question permet de tout mettre au niveau du dépôt, de l'environnement ou de l'organisation. Une clé lue par le pipeline mais absente du coffre est signalée (`corral vault set <CLÉ>`).

Avec le plugin intégré **Forge GitHub** activé, le bouton **Publier** passe par la CLI GitHub (`gh`), avec les mêmes niveaux ; sans lui, Corral publie par l'API. Le plugin ajoute **Sur GitHub…** (toutes les variables et tous les secrets du dépôt, à chaque niveau, comparés au coffre), **Ranger GitHub** (supprime, après votre choix, ce que ni le coffre ni le pipeline ne connaissent) et les commandes `set` et `delete` pour modifier ou supprimer une entrée distante.
<!-- corral:section:end id="s05" -->

<!-- corral:section:start id="s06" type="section" title="En commandes" order="6" after="s05" -->
## En commandes

```
corral vault                      # état et inventaire (noms seulement)
corral vault init
corral vault set API_KEY --repo flipova.api --env prod
corral vault set SUPABASE_URL --shared --env all --plain
corral vault get API_KEY --repo flipova.api --env prod --reveal
corral vault resolve --repo flipova.api --env staging
corral vault import .env.local --repo flipova.api --env dev
corral vault run --env dev --repo flipova.api -- npm run dev
corral vault publish --repo flipova.api --env prod
corral vault doc --repo flipova.api
corral vault backup | rekey | lock
corral vault key-status | key-set | key-unset
```
<!-- corral:section:end id="s06" -->

<!-- corral:section:start id="s07" type="section" title="Format (pour référence)" order="7" after="s06" -->
## Format (pour référence)

Enveloppe JSON `{v:1, alg:"aes-256-gcm", kdf:"scrypt", salt, iv, tag, data}` en base64 ; clé `scrypt(phrase, salt, 32)` aux paramètres par défaut. Contenu : `{v:2, shared:{CLÉ:entrée}, repos:{dépôt:{CLÉ:entrée}}}`, entrée `{secret, dev?, staging?, prod?, value?}` (`value` vaut pour tous les environnements).
<!-- corral:section:end id="s07" -->
