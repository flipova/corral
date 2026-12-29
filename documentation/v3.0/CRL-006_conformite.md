<!-- corral:section:start id="s01" type="intro" title="Conformité" order="1" after="" -->
# Conformité

Les fichiers suivent les conventions de la forge de chaque dépôt (celle de son origine).

La conformité compare chaque dépôt à la base Corral. **Vérifier toute la flotte** remplit la matrice ; cliquer sur un dépôt ouvre son détail.

| Contrôle | Réussi quand | Correction proposée |
|---|---|---|
| Cloné | le dossier est un clone git | Cloner (écran Dépôts) |
| Origin | un remote `origin` existe | à faire à la main |
| README | `README.md` existe | un README minimal avec le nom du dépôt |
| LICENSE | un fichier de licence existe | licence propriétaire par défaut, MIT si `CORRAL_LICENSE=MIT`, au nom de `entity` dans `legal/profile.json` (ou de l'organisation) |
| .env ignorés | `.gitignore` couvre `.env` et `.env.*` | les lignes ajoutées au `.gitignore` |
| Pas de .env suivi | aucun fichier `.env` n'est suivi par git | à faire à la main (`git rm --cached`) |
| ENVIRONMENT.md | le document des variables existe | généré depuis le coffre (déverrouillé) |
| Mises à jour des dépendances | GitHub : `.github/dependabot.yml` ou une configuration Renovate ; autres forges : une configuration Renovate | GitHub : Dependabot par écosystème détecté (npm, pip, cargo, gomod, composer, bundler, docker) ; GitLab, Gitea, Forgejo : `renovate.json` (un bot Renovate doit tourner pour le dépôt) |
| CODEOWNERS | `CODEOWNERS` à la racine, dans `docs/`, `.github/`, `.gitlab/` ou `.gitea/` | `* <CORRAL_OWNER>` dans `.github/`, `.gitlab/` ou `.gitea/` selon la forge |
| Contrat CI | `ci/ci.yml` existe | depuis l'écran Pipelines |
| Pipeline | le fichier de la forge porte le marqueur `# corral-pipeline` : `.github/workflows/release.yml` (GitHub), `.gitea/workflows/release.yml` (Gitea), `.forgejo/workflows/release.yml` (Forgejo), `.gitlab-ci.yml` (GitLab) | depuis l'écran Pipelines (`corral ci sync`) |
| Un seul workflow | `.github/workflows/` contient le pipeline généré depuis `ci/ci.yml` (en-tête `# corral-pipeline`) et, à côté, seulement les workflows que `ci/ci.yml` nomme dans `companions` avec leur raison (tâche planifiée, build à la demande) ; tout autre tourne à côté sur les mêmes événements. Un workflow nommé et absent est signalé aussi | les autres sont supprimés, après une question qui les liste ; ce qu'ils faisaient se déclare dans `ci/ci.yml` ; à commiter ensuite |
| Garde-fou | le hook pre-commit `# corral-guard` est installé | un hook qui refuse les commits sur la branche par défaut (`CORRAL_ALLOW_DEFAULT=1` pour forcer), les fichiers `.env` (sauf `.env.example`) et les clés privées |
| À jour | ni retard sur l'amont ni conflit | Pull |
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="Corriger" order="2" after="s01" -->
## Corriger

**Écrire les fichiers manquants** crée directement chaque fichier à sa place, sous son nom, selon la forge du dépôt : README, LICENSE, `.gitignore` complété (jamais remplacé), ENVIRONMENT.md depuis le coffre, Dependabot ou Renovate, CODEOWNERS, contrat `ci/ci.yml` proposé d'après la pile du projet, pipeline généré depuis le contrat, garde-fou pre-commit. Un fichier existant n'est jamais écrasé ; un fichier qui demande une valeur (`CORRAL_OWNER` pour CODEOWNERS) est laissé de côté avec la raison. Rien n'est commité : les fichiers apparaissent dans **Modifications**.

Les contrôles marqués d'un point (·) ne s'appliquent pas (par exemple un dépôt non cloné).
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="En commandes" order="3" after="s02" -->
## En commandes

```
corral doctor                     # toute la flotte
corral conform --repo flipova.api # un dépôt
corral conform --repo flipova.api --fix
```
<!-- corral:section:end id="s03" -->
