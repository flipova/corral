<!-- corral:section:start id="s01" type="intro" title="Principes de sécurité" order="1" after="" -->
# Principes de sécurité

1. **Une valeur secrète n'existe qu'à deux endroits** : dans `corral.vault`, chiffrée, et dans la mémoire de la session pendant son usage. Elle n'est jamais écrite dans `corral.env` en clair par Corral sans saisie explicite, ni dans les paramètres VS Code, les journaux, l'historique du terminal ou les scripts.
2. **Saisie masquée uniquement** : `vault set`, `env set` d'une clé sensible et les boutons des écrans ouvrent une saisie masquée. Une valeur fournie en argument est ignorée.
3. **Affichage bref** : une valeur affichée dans l'écran Coffre est masquée de nouveau après 20 secondes ; l'inventaire ne montre que des noms.
4. **Verrouillage automatique** : la phrase de passe reste en mémoire au plus `corral.vault.lockMinutes` minutes.
5. **Chiffrement standard** : AES-256-GCM authentifié, clé dérivée par scrypt, sel et vecteur aléatoires à chaque écriture.
6. **Écritures sûres** : fichiers écrits dans un temporaire puis renommés, mode 600 pour le coffre et `~/.corral/key`, dix sauvegardes du coffre.
7. **Publication explicite** : la publication vers la forge passe par son API en HTTPS, après relecture et confirmation ; sur GitHub, chaque secret est chiffré avec la clé publique du dépôt avant l'envoi.
8. **Rien d'irréversible en silence** : confirmation avant suppression, retrait, création distante ou écriture de fichier ; aucun commit ni push automatique.
9. **Processus maîtrisés** : pas de shell, délais, annulation (Ctrl+C), sortie lue sans être interprétée.
10. **Espace de confiance** : l'extension refuse de s'activer dans un espace de travail non approuvé ; les webviews ont une politique de contenu stricte (aucun script externe ni en ligne).
11. **Fichiers ignorés** : `corral.env`, `corral.vault` et `.corral/` sont ajoutés au `.gitignore` du dossier de départ ; le garde-fou pre-commit bloque les `.env` et les clés privées dans les dépôts.
12. **Jetons de forge** : lus dans l'environnement, `corral.env` ou le stockage secret de VS Code (`corral forge login`), jamais écrits dans une URL, un remote git ou un journal ; `corral forge logout` oublie le jeton enregistré.
13. **Pas de blocage** : les opérations d'un dépôt sont mises en file (jamais refusées), les écritures de `repos.txt`, `corral.env` et `corral.vault` prennent un verrou de fichier partagé avec la CLI (repris s'il est périmé ou si son processus a disparu), et les refus de git pour `index.lock` sont réessayés.
14. **Téléphone** : un téléphone entre avec un code à usage unique et une réponse donnée sur l'ordinateur, en https seulement ; il ne contient l'espace de travail que s'il y a été installé, avec un second accord. Synchronisé par la forge : dépôts privés seulement, jamais `corral.env` ni le coffre.
<!-- corral:section:end id="s01" -->
