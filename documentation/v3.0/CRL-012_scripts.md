<!-- corral:section:start id="s01" type="intro" title="Scripts" order="1" after="" -->
# Scripts

Un script est une suite de commandes `corral`, enregistrée pour cet espace de travail et rejouée d'un clic ou d'une commande. Les commandes s'exécutent dans l'ordre ; une erreur arrête la suite.
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="L'écran Scripts" order="2" after="s01" -->
## L'écran Scripts

- **Nouveau script** : un nom et une commande par ligne (le préfixe `corral` est facultatif).
- **Lancer** ouvre le terminal et montre la sortie de chaque étape.
- La **bibliothèque** propose des points de départ : synchro du matin (`fetch ; pull ; status`), audit de la flotte (`doctor`), nouvelle machine (`bootstrap ; doctor`). **Utiliser** les copie dans l'éditeur pour les adapter.
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="En commandes" order="3" after="s02" -->
## En commandes

```
corral script save matin -- fetch ; pull ; status
corral script list
corral script run matin
corral script rm matin
```

Les scripts sont stockés dans l'état de l'espace de travail VS Code, pas dans un fichier du dépôt. Un script ne peut contenir que des commandes `corral` : pas de shell arbitraire (pour une commande git sur chaque clone, utilisez `corral exec -- …`). Les étapes qui demandent une confirmation ou une valeur masquée la demandent aussi dans un script.
<!-- corral:section:end id="s03" -->
