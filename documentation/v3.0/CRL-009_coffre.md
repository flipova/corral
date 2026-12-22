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
| GitHub | niveau dépôt | environnement `staging` | environnement `production` | chiffrés avec la clé publique du dépôt (sealed box libsodium) avant l'envoi |
| GitLab | `environment_scope` `*` | `staging` | `production` | variables masquées ; une valeur que GitLab refuse de masquer (moins de 8 caractères, espaces) est publiée non masquée, avec un avertissement |
| Gitea, Forgejo | niveau dépôt | niveau dépôt | niveau dépôt | secrets Actions ; ces forges n'ont pas d'environnements, ce qui est signalé |

Une variable qui existe déjà est mise à jour. Les environnements GitHub manquants sont créés.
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
