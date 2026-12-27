<!-- corral:section:start id="s01" type="intro" title="Questions fréquentes et dépannage" order="1" after="" -->
# Questions fréquentes et dépannage
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="Je n'ai rien : pas de dossier de départ, ni ici ni sur une forge" order="2" after="s01" -->
## Je n'ai rien : pas de dossier de départ, ni ici ni sur une forge

Accueil, **Partir de zéro** (ou `corral new-workspace`). Corral demande le dossier, la forge et l'organisation, crée le dossier de départ, et peut le mettre sur la forge en dépôt privé. Détails : *Prise en main*.
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="Corral ne trouve pas le dossier de départ" order="3" after="s02" -->
## Corral ne trouve pas le dossier de départ

Ouvrez le dossier qui contient `repos.txt`, ou son parent, ou réglez `corral.starter`. S'il est seulement sur la forge, **J'ai déjà un dépôt de départ (URL)** le clone.
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="Le dossier de départ n'apparaît pas dans les dépôts" order="4" after="s03" -->
## Le dossier de départ n'apparaît pas dans les dépôts

C'est voulu : il est géré par git, mais c'est le dossier de la flotte, pas un dépôt de la flotte. Ses fichiers sont dans **Fichiers du projet**, panneau *Dossier de départ*.
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="La forge a des secrets que Corral ne liste pas" order="5" after="s04" -->
## La forge a des secrets que Corral ne liste pas

**Coffre et forge** liste chaque clé du dépôt, de ses environnements et de Dependabot (*vault-drift* 2.4 et suivants ; avant, une clé connue du coffre mais lue par aucun workflow était omise). *Not read by the pipelines* veut dire qu'aucun workflow ne nomme la clé : le code peut s'en servir. La colonne **In the code** donne le fichier et la ligne ; le nettoyage ne prend qu'une clé trouvée nulle part dans la flotte. Beaucoup de ces copies viennent d'une version de Corral d'avant 3.2.16, qui envoyait tout le coffre.
<!-- corral:section:end id="s05" -->

<!-- corral:section:start id="s06" type="section" title="Publier laisse des clés de côté" order="6" after="s05" -->
## Publier laisse des clés de côté

Aucun workflow du dépôt ne les nomme, et Publier le dit. Une clé que l'application lit quand elle tourne va sur sa plateforme (**Hosting platform…**). Une clé qu'un workflow doit lire se nomme dans `ci/ci.yml` ; générez de nouveau le pipeline, puis publiez.
<!-- corral:section:end id="s06" -->

<!-- corral:section:start id="s07" type="section" title="Le pipeline dit qu'un secret manque" order="7" after="s06" -->
## Le pipeline dit qu'un secret manque

Le `ci/CI.md` du dépôt liste ce que lit son pipeline. Mettez la valeur dans le coffre, puis `corral vault publish --repo <nom> --env <staging|prod> --only <CLÉ>`. Un secret d'environnement n'est pas vu par les contrôles : une clé lue par les deux va au niveau du dépôt, ce que Corral trouve de lui-même.
<!-- corral:section:end id="s07" -->

<!-- corral:section:start id="s08" type="section" title="git ne peut pas envoyer alors que Corral est connecté" order="8" after="s07" -->
## git ne peut pas envoyer alors que Corral est connecté

Le jeton de Corral sert à l'API de la forge. Git se connecte de son côté : gestionnaire d'identifiants pour https, clé pour ssh (`CORRAL_GIT_PROTOCOL=ssh`). Faites une fois un `git push` dans un terminal, puis relancez l'action.
<!-- corral:section:end id="s08" -->

<!-- corral:section:start id="s09" type="section" title="Une commande attend son tour" order="9" after="s08" -->
## Une commande attend son tour

Deux opérations sur un même dépôt passent l'une après l'autre ; une demande identique déjà en cours n'est pas relancée. Un verrou laissé par un processus arrêté est repris automatiquement ; sinon `corral unlock`.
<!-- corral:section:end id="s09" -->

<!-- corral:section:start id="s10" type="section" title="La forge refuse l'accès" order="10" after="s09" -->
## La forge refuse l'accès

Vérifiez le jeton : **Intégrations**, ou `corral forge`. Il vient de l'environnement, de `corral.env` (nom de la variable seulement), du stockage secret de VS Code ou de GitHub CLI.
<!-- corral:section:end id="s10" -->

<!-- corral:section:start id="s11" type="section" title="La documentation consolidée n'a pas de PDF" order="11" after="s10" -->
## La documentation consolidée n'a pas de PDF

Le PDF passe par Chrome ou Edge. Sans navigateur trouvé, réglez `CORRAL_CHROME` ; le HTML et le Markdown sont écrits quoi qu'il arrive.
<!-- corral:section:end id="s11" -->

<!-- corral:section:start id="s12" type="section" title="La connexion GitHub CLI échoue dans PowerShell" order="12" after="s11" -->
## La connexion GitHub CLI échoue dans PowerShell

Une commande comme `"C:\Program Files\GitHub CLI\gh.exe" auth login` est refusée par PowerShell (« Jeton inattendu »), qui demande l'opérateur `&` devant un chemin entre guillemets : `& "C:\Program Files\GitHub CLI\gh.exe" auth login --hostname github.com --web`. Corral lance maintenant GitHub CLI comme programme du terminal, sans passer par le shell. GitHub CLI n'est d'ailleurs qu'une source de jeton parmi d'autres : l'avertissement n'apparaît que si la forge n'est vraiment pas joignable.
<!-- corral:section:end id="s12" -->

<!-- corral:section:start id="s13" type="section" title="La version affichée ne correspond pas aux versions publiées" order="13" after="s12" -->
## La version affichée ne correspond pas aux versions publiées

Corral compare les tags locaux, ceux de la forge, le manifeste et les versions publiées, dans la série du dépôt (par exemple `@org/paquet@1.2.0`). Suivez la solution affichée : récupérer les tags, aligner les manifestes ou récupérer la version depuis le tag. Pour forcer une série, écrivez `"tagPrefix"` dans `corral.release.json`.
<!-- corral:section:end id="s13" -->

<!-- corral:section:start id="s14" type="section" title="L'onglet ne se détache pas" order="14" after="s13" -->
## L'onglet ne se détache pas

La fenêtre à part demande VS Code 1.86 ou plus récent.
<!-- corral:section:end id="s14" -->

<!-- corral:section:start id="s15" type="section" title="Le site public refuse un document" order="15" after="s14" -->
## Le site public refuse un document

Le site n'accepte que le contenu public sans zone ouverte et des fichiers nommés par une référence (`CRL-001_…`). Remplissez les zones dans l'écran Documents.
<!-- corral:section:end id="s15" -->

<!-- corral:section:start id="s16" type="section" title="Android arrête Corral" order="16" after="s15" -->
## Android arrête Corral

Retirez Termux de l'optimisation de la batterie (réglages d'Android, Applications, Termux, Batterie), puis `corral open` dans Termux. `corral log` donne la raison d'un démarrage raté.
<!-- corral:section:end id="s16" -->

<!-- corral:section:start id="s17" type="section" title="Le téléphone ne se synchronise pas" order="17" after="s16" -->
## Le téléphone ne se synchronise pas

**Hors de portée** : l'ordinateur dort, VS Code est fermé, ou le réseau qui les relie (Tailscale, Wi-Fi) est coupé d'un côté. Activez **Par la forge** sur les deux appareils pour s'en passer. **Dépôt public** : son travail en cours serait lisible par tous, il ne passe qu'en direct. L'écran **Synchronisation** donne la raison pour chaque dépôt.
<!-- corral:section:end id="s17" -->
