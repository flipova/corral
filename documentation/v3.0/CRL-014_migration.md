<!-- corral:section:start id="s01" type="intro" title="Venir de l'ancienne CLI" order="1" after="" -->
# Venir de l'ancienne CLI
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="Ce qui ne change pas" order="2" after="s01" -->
## Ce qui ne change pas

Corral 3 lit et écrit **les mêmes fichiers** que la CLI `corral` : `repos.txt`, `corral.env`, `corral.vault` (même chiffrement, même structure), `ci/ci.yml`, les `corral.*.json`. Les deux peuvent coexister : un changement fait par l'une apparaît dans l'autre.
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="Correspondance" order="3" after="s02" -->
## Correspondance

| CLI | Extension |
|---|---|
| `corral bootstrap`, `clone`, `fetch`, `pull`, `exec` | écran Dépôts, ou les mêmes commandes dans le terminal Corral |
| `corral init`, `setup` | Créer sur la forge, écran Conformité |
| `corral forge` | Accueil (carte Forge), `corral forge login` |
| `corral doctor`, `conform` | écran Conformité |
| `corral env …` | écran Environnement |
| `corral vault …` | écran Coffre |
| `corral ci …` | écran Pipelines |
| `corral release …` | écran Versions |
| `corral docs …` | écran Documentation |
| GUI : Overview, Work | Accueil, Dépôts, Modifications |
| GUI : BranchMap | Branches (liste, actions, graphe) |
| GUI : Release | Versions |
| `corral docs create`, `fill`, `fields`, `docs edit` | Documents (modèles du pack, zones à remplir) |
| GUI : Conformity, Settings, Runners | Conformité, Environnement, Pipelines |
| GUI : Terminal, Commands, Scripts, History, Log | Terminal, Commandes, Scripts, Historique |
| GUI : Guide, Docs, Assistant | Accueil guidé, visite guidée, Documentation |
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="Ce qui a été corrigé par rapport à l'ancien Corral" order="4" after="s03" -->
## Ce qui a été corrigé par rapport à l'ancien Corral

- **Plus d'installation séparée** : l'ancienne extension appelait une CLI installée à part ; tout est maintenant dans le VSIX, sans dépendance npm.
- **Plus de secrets dans la ligne de commande** : l'ancienne CLI acceptait `vault set CLÉ valeur` ; la valeur est désormais toujours demandée, masquée, et n'apparaît ni dans l'historique ni dans les journaux.
- **Plus d'écriture sans aperçu** : les corrections de conformité montrent chaque fichier et attendent un accord ; rien n'est commité automatiquement.
- **Plus de mise à jour qui fusionne** : `pull` est en avance rapide uniquement.
- **Plus de processus via un shell** : git est lancé directement, avec délai et annulation.
- **Plus de « opération déjà en cours »** : les commandes lancées deux fois attendent leur tour ou fusionnent, au lieu d'échouer ou de laisser un verrou.
- **Plus de dépendance à GitHub CLI** : la flotte (clonage, création, publication du coffre, état) passe par l'API de la forge, quelle qu'elle soit.
- **Plus de coffre écrasé par erreur** : écriture atomique et dix sauvegardes automatiques.
- **Plus d'écrans séparés à jongler** : une seule fenêtre, une navigation, un sélecteur de dépôt, une recherche (Ctrl+K), un terminal intégré aux écrans.
- **Thème respecté** : couleurs de VS Code (clair, sombre, contraste élevé) avec l'accent Flipova, au lieu d'une interface à part.
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="Pas encore repris" order="5" after="s04" -->
## Pas encore repris

- Sur github.com, les écrans du dépôt (Source, Pull requests, Tickets, Pipelines, Versions…) utilisent encore GitHub CLI ; sur GitLab, Gitea, Forgejo et GitHub Enterprise, ils passent par l'API avec le jeton de la forge.

- La traduction des descriptions des 59 clés de `corral.env` (en anglais, comme dans la CLI).
- L'assistant conversationnel de l'ancienne GUI.
<!-- corral:section:end id="s05" -->
