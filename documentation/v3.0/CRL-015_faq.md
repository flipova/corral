<!-- corral:section:start id="s01" type="intro" title="Questions fréquentes et dépannage" order="1" after="" -->
# Questions fréquentes et dépannage
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="Corral ne trouve pas le dossier de départ" order="2" after="s01" -->
## Corral ne trouve pas le dossier de départ

Ouvrez le dossier qui contient `repos.txt`, ou son parent, ou réglez `CORRAL_STARTER`. Sans dossier, **Mettre en place depuis une URL** clone le dépôt de départ et ouvre l'espace de travail.
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="Le dossier de départ n'apparaît pas dans les dépôts" order="3" after="s02" -->
## Le dossier de départ n'apparaît pas dans les dépôts

C'est voulu : il est géré par git, mais c'est le dossier de la flotte, pas un dépôt de la flotte. Ses fichiers sont dans **Fichiers du projet**, panneau *Dossier de départ*.
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="Une commande attend son tour" order="4" after="s03" -->
## Une commande attend son tour

Deux opérations sur un même dépôt passent l'une après l'autre ; une demande identique déjà en cours n'est pas relancée. Un verrou laissé par un processus arrêté est repris automatiquement ; sinon `corral unlock`.
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="La forge refuse l'accès" order="5" after="s04" -->
## La forge refuse l'accès

Vérifiez le jeton : **Intégrations**, ou `corral forge`. Il vient de l'environnement, de `corral.env` (nom de la variable seulement), du stockage secret de VS Code ou de GitHub CLI.
<!-- corral:section:end id="s05" -->

<!-- corral:section:start id="s06" type="section" title="La documentation consolidée n'a pas de PDF" order="6" after="s05" -->
## La documentation consolidée n'a pas de PDF

Le PDF passe par Chrome ou Edge. Sans navigateur trouvé, réglez `CORRAL_CHROME` ; le HTML et le Markdown sont écrits quoi qu'il arrive.
<!-- corral:section:end id="s06" -->

<!-- corral:section:start id="s07" type="section" title="La connexion GitHub CLI échoue dans PowerShell" order="7" after="s06" -->
## La connexion GitHub CLI échoue dans PowerShell

Une commande comme `"C:\Program Files\GitHub CLI\gh.exe" auth login` est refusée par PowerShell (« Jeton inattendu »), qui demande l'opérateur `&` devant un chemin entre guillemets : `& "C:\Program Files\GitHub CLI\gh.exe" auth login --hostname github.com --web`. Corral lance maintenant GitHub CLI comme programme du terminal, sans passer par le shell. GitHub CLI n'est d'ailleurs qu'une source de jeton parmi d'autres : l'avertissement n'apparaît que si la forge n'est vraiment pas joignable.
<!-- corral:section:end id="s07" -->

<!-- corral:section:start id="s08" type="section" title="La version affichée ne correspond pas aux versions publiées" order="8" after="s07" -->
## La version affichée ne correspond pas aux versions publiées

Corral compare les tags locaux, ceux de la forge, le manifeste et les versions publiées, dans la série du dépôt (par exemple `@org/paquet@1.2.0`). Suivez la solution affichée : récupérer les tags, aligner les manifestes ou récupérer la version depuis le tag. Pour forcer une série, écrivez `"tagPrefix"` dans `corral.release.json`.
<!-- corral:section:end id="s08" -->

<!-- corral:section:start id="s09" type="section" title="L'onglet ne se détache pas" order="9" after="s08" -->
## L'onglet ne se détache pas

La fenêtre à part demande VS Code 1.86 ou plus récent.
<!-- corral:section:end id="s09" -->

<!-- corral:section:start id="s10" type="section" title="Le site public refuse un document" order="10" after="s09" -->
## Le site public refuse un document

Le site n'accepte que le contenu public sans zone ouverte et des fichiers nommés par une référence (`CRL-001_…`). Remplissez les zones dans l'écran Documents.
<!-- corral:section:end id="s10" -->
