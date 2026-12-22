<!-- corral:section:start id="s01" type="intro" title="Documents et pack d'assets" order="1" after="" -->
# Documents et pack d'assets

Corral produit la documentation d'un dépôt à partir des **modèles** d'un **pack d'assets**, comme la CLI (`corral docs …`) : les deux lisent et écrivent les mêmes fichiers.

```
pack d'assets (<org>.assets)               dépôt
 ├ docs/metadata.json   (index)             documentation/v0.1/
 ├ docs/md/NN_Modele.md (modèles)   ──▶      FLP-001_Compte_Rendu_de_Reunion_v0.1.md
 ├ docs/md/schemas/     (schémas)            FLP-002_Systeme_et_Architecture_v0.1.md
 ├ docs/TEMPLATES.md    (liste des modèles)
 ├ design/tokens.xml, themes.xml (charte)
 └ visuals/logos/       (logos)
```
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="Où Corral trouve le pack" order="2" after="s01" -->
## Où Corral trouve le pack

Dans cet ordre : `CORRAL_ASSETS` (environnement ou `corral.env`, relatif au dossier de départ), le réglage `corral.docsAssets`, puis `<org>.assets` ou `<org>-assets` dans le dossier des clones, son parent ou son grand-parent (l'organisation sans tenir compte de la casse), puis `assets` ou `docs-assets` s'ils contiennent `docs/metadata.json`.
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="Créer le pack s'il manque" order="3" after="s02" -->
## Créer le pack s'il manque

**Documents → Modèles et charte → Créer le pack** (ou `corral docs pack create`) propose :

| Choix | Effet |
|---|---|
| Sur la forge, puis cloner | crée le dépôt privé `<org>.assets` sur la forge (GitHub, GitLab, Gitea, Forgejo), l'ajoute à `repos.txt`, le clone et y écrit le pack |
| Dossier local | crée `<org>.local.assets`, `git init`, l'ajoute à `repos.txt` (marqué `"local": true` dans `docs/metadata.json`) |
| Dossier existant | écrit `CORRAL_ASSETS` dans `corral.env` |

Le pack écrit est conforme à l'outil : `docs/metadata.json`, les **34 modèles** et les **17 schémas** du kit Flipova, `docs/TEMPLATES.md`, un `design/` **neutre** (jetons et thèmes clair et sombre, couleur principale `#245B65`, polices système : ce n'est la charte d'aucune marque), des **logos génériques** au nom de l'organisation (`logo-cover.svg`, `logo-header.svg`, `logo-footer.svg`, `mark.svg`, `mark.png`, `favicon.png`), un `README.md` et un `.gitignore`. Remplacez les couleurs dans `design/` et les logos dans `visuals/logos/` (mêmes noms, ou la clé `images` de `docs/metadata.json`). Rien n'est commité : les fichiers apparaissent dans **Modifications**.
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="Créer un document" order="4" after="s03" -->
## Créer un document

**Nouveau document** : un modèle du pack (ou la base vierge), une référence (proposée : le préfixe le plus utilisé du dépôt puis le numéro suivant, sinon `CORRAL_DOC_PREFIX`), un titre facultatif (sinon « produit, type de modèle ») et la version. Le fichier est écrit dans `documentation/<version>/<REF>_<Modèle>_<version>.md` ; un document existant n'est jamais écrasé.

Les zones automatiques **&#91;=clé&#93;** sont remplies tout de suite : titre, référence, version, date, propriétaire (`git config user.name`), statut, organisation, dépôt, fiche produit (`corral.product.json`), derniers commits, branche, adresse du dépôt et des tickets sur la forge, dernière version.
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="Remplir les zones" order="5" after="s04" -->
## Remplir les zones

**Remplir** liste les zones **&#91;?…&#93;** du document, groupées par section, avec la ligne et le texte autour :

| Consigne | Saisie proposée |
|---|---|
| `JJ/MM/AAAA` | texte, bouton **Aujourd'hui** |
| `Brouillon / En revue / Validé` (2 à 6 choix) | boutons de choix |
| longue (plus de 70 caractères) ou dans un schéma | zone de texte |
| autre | champ texte |

**Enregistrer** écrit les zones remplies (elles deviennent du texte normal) ; les autres restent pour plus tard. Si le fichier a changé entre-temps (éditeur, CLI), l'enregistrement est refusé plutôt que d'écrire au mauvais endroit : rechargez.

Le menu d'un document : ouvrir dans l'éditeur avec l'aperçu, **insérer un schéma** du pack après une section, **rafraîchir les zones automatiques**, changer le **statut**, aperçu et export (Markdown, HTML, PDF, par audience), **retirer** (déplacé dans les sauvegardes, jamais supprimé).
<!-- corral:section:end id="s05" -->

<!-- corral:section:start id="s06" type="section" title="Versions" order="6" after="s05" -->
## Versions

Les documents d'une même version vivent ensemble dans `documentation/vX.Y/`. **Nouvelle version** copie tous les documents dans la version suivante en rafraîchissant `doc.version` et `doc.date` ; une version existante n'est jamais écrasée.
<!-- corral:section:end id="s06" -->

<!-- corral:section:start id="s07" type="section" title="Sans dépôt choisi" order="7" after="s06" -->
## Sans dépôt choisi

L'écran Documents montre quand même les **modèles et la charte** du pack d'assets (ils valent pour toute l'organisation) et donne accès à l'écran **Style** ; choisir un dépôt ouvre ses documents.
<!-- corral:section:end id="s07" -->

<!-- corral:section:start id="s08" type="section" title="Référence des documents" order="8" after="s07" -->
## Référence des documents

La référence d'un nouveau document se remplit selon le modèle choisi : `PRÉFIXE-CODE-NNN`. Le préfixe vient de `CORRAL_DOC_PREFIX` (`corral.env`), sinon du préfixe le plus utilisé du dépôt ; le code vient du modèle (ARC pour l'architecture, SPC pour les spécifications, GST pour la prise en main, REF pour la référence, FAQ, REL pour les notes de version…) ; le numéro est le suivant libre pour ce préfixe et ce code. Changer de modèle change la référence proposée, tant que vous ne l'avez pas modifiée.
<!-- corral:section:end id="s08" -->

<!-- corral:section:start id="s09" type="section" title="L'éditeur" order="9" after="s08" -->
## L'éditeur

Un document s'ouvre dans l'**éditeur** : ce que vous voyez est ce qui est exporté. Chaque bloc du document (section, schéma) est une carte :

- **Texte mis en forme** : style de paragraphe (texte, titres 1 à 3, citation, bloc de code), gras, italique, barré, code, lien, listes à puces et numérotées, tableau, ligne de séparation, image ;
- **Texte à trous** : les zones à remplir sont des pastilles ; un clic écrit la valeur à sa place. **[?]** ajoute une zone à remplir, **[=]** une zone automatique (titre, version, date, organisation, dépôt…) ; les zones automatiques et les commentaires des modèles sont gardés tels quels ;
- **Schémas** : la source Mermaid à gauche, l'aperçu à droite, mis à jour à la frappe ; une légende par schéma ;
- **Images** : copiées à côté du document (`documentation/vX.Y/assets/`), sous un nom sûr ;
- **Par bloc** : qui le lit (tous, équipe et plus, interne et audit, audit seulement), nouvelle section, nouveau schéma, schéma du pack, retrait (la page de garde est verrouillée : Corral la remplit).

**Versions.** Si le document est déjà commité dans la dernière version, Corral demande où vont les modifications : **commencer la version suivante** (chaque document de la version est copié, avec ses images, dates et version rafraîchies, puis vos modifications sont appliquées à la copie ; la version précédente reste telle quelle), ou les garder dans la version actuelle. Un document en cours (modifié, pas encore commité) est enregistré sans question. Chaque enregistrement est tracé dans `documentation/vX.Y/CHANGES.md` : date, auteur, document, version d'origine, et la différence de chaque bloc modifié.

**Enregistrer** (ou Ctrl+S) n'écrit que les blocs modifiés, en Markdown : le reste du fichier ne change pas d'un octet. Si le fichier a changé sur le disque entre-temps, l'enregistrement est refusé plutôt que d'écraser. Le mode **Zones à remplir** reste disponible pour remplir les zones une par une.
<!-- corral:section:end id="s09" -->

<!-- corral:section:start id="s10" type="section" title="Documentation consolidée" order="10" after="s09" -->
## Documentation consolidée

**Documentation consolidée** (onglet Documents, ou `corral docs consolidate --repo <nom>`) assemble tous les documents de la version en **un seul document complet**, dans `.corral/out/docs/<dépôt>/` :

| Élément | Contenu |
|---|---|
| Page de garde | logo de couverture du pack, organisation, titre, version, date, diffusion et ce qu'elle permet |
| Table des matières | chaque document et ses sections, avec liens ; zones restantes pour l'interne et l'audit |
| Documents | un par page sur papier ; schémas Mermaid dessinés, images copiées |
| Suivi des documents | interne et audit : statut, zones à remplir, date de modification (et fichier source pour l'audit) |
| Sur papier | en-tête (organisation, titre, diffusion) et pied de page (diffusion, dépôt, version, numéro de page) sur chaque page sauf la garde |

La **charte** du pack s'applique : couleur principale, polices (`design/tokens.xml`, et les fichiers de police du dossier `fonts/` du pack), logos (`images` de `docs/metadata.json`). L'**audience** décide du contenu : les blocs destinés à une audience plus élevée sont retirés, les secrets et adresses e-mail masqués, et pour le public les adresses internes aussi.

| Audience | Pour qui |
|---|---|
| Public | diffusion libre |
| Équipe | les équipes du projet |
| Interne | l'organisation, avec le suivi des documents |
| Audit | tout, avec le suivi des documents et les sources |

Les fichiers : `README.md` (lisible sur GitHub), `README.html`, `README.pdf` sur demande (Chrome ou Edge), `README.css`, `assets/`, `index.json`, et `docs/INDEX.md` pour la flotte.

**Exporter un document** (menu d'un document, ou l'onglet Publication) produit la même mise en page pour ce seul document, `<RÉF>-<audience>.html`, `.pdf` ou `.md`, dans le même dossier, puis l'ouvre. Il n'y a ni boîte de dialogue ni notification à fermer : les boutons restent disponibles pendant et après l'export.
<!-- corral:section:end id="s10" -->

<!-- corral:section:start id="s11" type="section" title="Publication" order="11" after="s10" -->
## Publication

L'onglet **Publication** reprend l'export filtré par audience (`internal`, `team`, `audit`, `public`), l'aperçu, la traduction DeepL du texte public, la relecture des traductions segment par segment, et la génération d'un site (Docusaurus, MkDocs, VitePress, mdBook, Sphinx).
<!-- corral:section:end id="s11" -->

<!-- corral:section:start id="s12" type="section" title="En commandes" order="12" after="s11" -->
## En commandes

```
corral docs pack                               # où est le pack, ce qu'il contient
corral docs pack create
corral docs list --repo flipova.api
corral docs new --repo flipova.api --template 22 --ref FLP-010
corral docs fields --repo flipova.api --ref FLP-010
```
<!-- corral:section:end id="s12" -->
