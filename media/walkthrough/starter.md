# Le dossier de départ

Corral part d'un dossier qui contient **repos.txt** : un nom de dépôt par ligne, `# nom` pour le désactiver.

```
flipova.app
flipova.api
# flipova.labs
```

À côté vivent **corral.env** (la configuration) et **corral.vault** (les secrets chiffrés), tous deux ignorés par git. Les clones se placent dans le dossier parent.

Corral cherche repos.txt dans les dossiers ouverts, leurs sous-dossiers et leurs parents. Le réglage `corral.starter` force un chemin. Sans dossier de départ, l'écran d'accueil propose d'en créer un.
