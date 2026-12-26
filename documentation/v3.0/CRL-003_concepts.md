<!-- corral:section:start id="s01" type="intro" title="Concepts et fonctionnement" order="1" after="" -->
# Concepts et fonctionnement
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="L'espace de travail" order="2" after="s01" -->
## L'espace de travail

```
espace/                          l'espace de travail : les clones vont ici
├── flipova.code-workspace       généré par Corral (dossier de départ + clones actifs)
├── corral/                      le dossier de départ (un dépôt git, mais pas un dépôt de la flotte)
│   ├── repos.txt                la flotte : un dépôt par ligne
│   ├── corral.env               la configuration (ignorée par git)
│   ├── corral.vault             les secrets chiffrés (ignoré par git)
│   ├── corral.policy.json …     les règles de toute la flotte
│   └── .corral/out/             ce que Corral génère (ignoré par git)
├── flipova.app/
├── flipova.api/
└── flipova.assets/              le pack d'assets de la documentation
```

Le dossier de départ est géré par git (il se clone, se met à jour, se publie), mais il n'apparaît jamais dans la liste des dépôts : c'est le dossier de la flotte elle-même.

**Partir de zéro** (accueil, ou `corral new-workspace`) en met un en place quand il n'y en a nulle part : voir *Prise en main*.

**J'ai déjà un dépôt de départ (URL)** (accueil, ou `corral init-workspace`) : Corral demande l'URL du dépôt de départ, puis le dossier de l'espace de travail ; il y clone le dossier de départ, propose de cloner toute la flotte à côté, écrit le fichier `.code-workspace` et l'ouvre.
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="Deux familles de fichiers Corral" order="3" after="s02" -->
## Deux familles de fichiers Corral

| Où | Fichiers | Portée |
|---|---|---|
| Dossier de départ | `corral.policy.json`, `corral.work.json`, `corral.licenses.json`, `corral.ecosystems.json`, `corral.ai.json`, `product.organization.json`, `legal/profile.json` | toute la flotte : règles, types de branche, licences, langages, modèles, organisation, entité juridique |
| Chaque dépôt | `corral.product.json`, `corral.release.json` | ce dépôt : fiche produit, type et registre de publication |

L'écran **Fichiers du projet** les montre côte à côte. Un dépôt peut avoir son propre `corral.policy.json` pour se restreindre davantage : les règles du dossier de départ s'appliquent toujours.
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="Le dossier des sorties" order="4" after="s03" -->
## Le dossier des sorties

Tout ce que Corral génère arrive dans `<dossier de départ>/.corral/out/` (ou `CORRAL_OUT`), hors des dépôts, comme dans la CLI :

| Dossier | Contenu |
|---|---|
| `docs/<dépôt>/` | documentation consolidée : `README.md`, `README.html` à la charte, `README.pdf`, `docs.css`, `assets/` (logos), `index.json` |
| `docs/INDEX.md` | une ligne par dépôt documenté |
| `reports/` | rapports (conformité de la flotte après chaque vérification complète) |
| `backups/` | copies de sécurité (coffre, documents retirés) |

L'écran **Sorties** parcourt ce dossier. Il ne contient jamais de secret.
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="La forge" order="5" after="s04" -->
## La forge

GitHub, GitLab, Gitea et Forgejo, par leur API ; le jeton vient de l'environnement, de `corral.env`, du stockage secret de VS Code ou de GitHub CLI. Voir *forges*.
<!-- corral:section:end id="s05" -->

<!-- corral:section:start id="s06" type="section" title="La version publique de Corral" order="6" after="s05" -->
## La version publique de Corral

Le dossier `corral/` du dossier de départ contient l'extension. **Écrire la version publique** (écran Dépôts, menu, ou `corral public`) en tire la version publique depuis le **dernier commit** (jamais les fichiers non commités), retire ce qui reste interne, et l'écrit dans le clone du dépôt public (`CORRAL_PUBLIC_REPO`, `corral` par défaut), ajouté à `repos.txt` et cloné au besoin. Ce dépôt se gère ensuite comme les autres : relecture dans Modifications, commit, publication, versions, site de documentation.

Le dossier `corral/` porte aussi son contrat `ci/ci.yml` et le sous-workflow `ci/lib/vscode-marketplace` : dans le dépôt public, **Générer le pipeline** écrit `release.yml`. Une version passe par deux tracks : **github** (tests, puis la release GitHub avec le `.vsix`, les sources et `SHA256SUMS`, sans rien à configurer) puis **marketplace**, qui publie sur les registres nommés par la variable de dépôt `CORRAL_VSCODE_REGISTRIES` (`marketplace,openvsx`) ; tant qu'elle n'est pas définie, rien n'est publié et le track passe. Une fois configuré, un tag de version publie l'extension gratuitement, sur le **Visual Studio Marketplace** par Trusted Publishing (aucun jeton : déclarez une fois, dans le publisher, le dépôt et le workflow `release.yml`) et sur **Open VSX** (secret `OVSX_PAT`, pour VSCodium, Cursor, Windsurf). Un tag alpha, beta ou rc publie une pré-version ; le Marketplace n'accepte que des versions `x.y.z`. Une version déjà publiée est sautée ; un registre pas encore configuré (pas de politique Trusted Publishing, pas de `OVSX_PAT`, namespace absent) ou qui refuse est sauté avec un avertissement et une ligne dans le résumé du job, sans faire échouer la version ; `required: true` dans les `with` de l'étape rend cet échec bloquant. Dans tous les cas, la release GitHub reçoit le `.vsix`, l'archive des sources et `SHA256SUMS`, même quand rien n'est publié sur les registres (une pré-version `x.y.z-rc.N` aussi, que le Marketplace refuse). Toute étape de livraison peut faire de même : un fichier déposé dans `$RUNNER_TEMP/release-assets` est attaché à la release, avec sa somme dans `SHA256SUMS`. Les jetons globaux d'Azure DevOps sont retirés depuis le 1er décembre 2026 : sur GitLab, où Trusted Publishing n'existe pas, il faut un jeton `VSCE_PAT` de portée Marketplace.

Si des fichiers de l'extension ne sont pas encore commités (par exemple `package.nls.json`), Corral les nomme et propose de commiter d'abord, ou d'exporter les fichiers de travail : ce que git ignore (`corral.env`, le coffre, les sorties) reste dehors.

`.corral-public.json` liste les fichiers exportés : au passage suivant, un fichier sorti de l'export est retiré, et les fichiers propres au dépôt public (son site `website/`, ses documents) ne sont jamais touchés.
<!-- corral:section:end id="s06" -->

<!-- corral:section:start id="s07" type="section" title="Exécutions simultanées" order="7" after="s06" -->
## Exécutions simultanées

Les opérations d'un même dépôt attendent leur tour, une demande identique en cours n'est pas relancée, les fichiers partagés avec la CLI prennent un verrou repris s'il est périmé, et les refus de git pour `index.lock` sont réessayés.
<!-- corral:section:end id="s07" -->

<!-- corral:section:start id="s08" type="section" title="L'interface" order="8" after="s07" -->
## L'interface

Corral s'ouvre au centre, dans un onglet. L'icône de la barre d'activité l'ouvre directement (la barre latérale se referme). L'onglet peut s'ouvrir **dans une fenêtre à part** et y revenir (bouton Fenêtre en haut de l'onglet, ou **Corral : Ouvrir Corral dans une fenêtre à part**, VS Code 1.86 ou plus récent).
<!-- corral:section:end id="s08" -->

<!-- corral:section:start id="s09" type="section" title="Langue" order="9" after="s08" -->
## Langue

L'interface de Corral suit la langue de VS Code. Pour la choisir : menu **Apparence et langue** (icône palette, en haut à droite), **Langue : Français** ou **Language: English**, ou le réglage `corral.language` (auto, fr, en). Le panneau se recharge aussitôt dans la langue choisie.
<!-- corral:section:end id="s09" -->

<!-- corral:section:start id="s10" type="section" title="Paquets de l'organisation : GitHub Packages, avec repli sur git" order="10" after="s09" -->
## Paquets de l'organisation : GitHub Packages, avec repli sur git

Les bibliothèques de l'organisation (`@org/…`) se publient en privé sur GitHub Packages : `corral deps publish` écrit `publishConfig` et `repository`, et le contrat les livre avec `deliver: { use: ci/lib/publish-github-packages }`. Les dépôts qui les utilisent passent par `corral deps registry` : chaque dépendance git du scope devient une version (`^1.4.1`), son URL git est gardée dans `corral.gitFallback` de package.json, et `.npmrc` sert le scope depuis `npm.pkg.github.com` avec le jeton lu dans `NODE_AUTH_TOKEN` (jamais écrit). Dans le pipeline, `ci/lib/node-install` (v2, `registry-scope: @org`, `packages-token: ${{ secrets.CORRAL_PACKAGES_TOKEN }}`) installe depuis le registre et, s'il refuse, depuis les URL de `corral.gitFallback`, avec un avertissement. `corral deps git` remet les URL git.
<!-- corral:section:end id="s10" -->

<!-- corral:section:start id="s11" type="section" title="Thème et style de l'organisation" order="11" after="s10" -->
## Thème et style de l'organisation

Le bouton **Apparence** (en haut de l'onglet), les réglages `corral.theme` et `corral.style`, ou `corral theme` et `corral style` dans le terminal :

| Réglage | Valeurs |
|---|---|
| `corral.theme` | `auto` (suit VS Code, par défaut), `light`, `dark` |
| `corral.style` | `organization` (par défaut) : le style de l'organisation ; `corral` : celui de Corral |

Le **style de l'organisation** vient de son pack d'assets. L'écran **Style** (groupe Configuration, ou **Apparence → Personnaliser pour l'organisation…**) est un formulaire qui ne propose que ce que le pack contient déjà :

| Champ | Choix proposés |
|---|---|
| Nom affiché | le `brand` de `docs/metadata.json`, modifiable |
| Thème du pack, clair et sombre | les thèmes de `design/themes.xml`, avec leur couleur principale |
| Couleur d'accent, clair et sombre | celle du thème, un jeton de couleur de `design/tokens.xml`, ou une autre couleur |
| Police | celle de VS Code, une famille de `design/tokens.xml` ou un fichier du dossier `fonts/` du pack |
| Logo | le symbole de Corral, ou une image du pack (`images` de `docs/metadata.json`, `visuals/logos/`) |
| Arrondis, densité | de 0 à 16 px ; confortable ou compacte |

L'aperçu montre le résultat en clair et en sombre. **Enregistrer dans le pack** écrit `corral/theme.json` avec des **références** (`token:primary.600`, `file:Marianne`, `visuals/logos/mark.svg`) : rien n'est recopié, et un changement du pack se retrouve dans Corral. Commitez le fichier dans le pack : toute l'organisation a le même Corral. Le texte posé sur la couleur (blanc ou presque noir) est choisi pour le contraste.
<!-- corral:section:end id="s11" -->
