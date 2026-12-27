<!-- corral:section:start id="s01" type="intro" title="Corral sur le téléphone" order="1" after="" -->
# Corral sur le téléphone

Le même Corral, sur un téléphone : ses écrans, ses plugins, ses questions, pour les projets de l'ordinateur où il tourne. L'extension sert la page ; aucun autre service, aucun compte à créer. Désactivé par défaut.
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="Le mettre en place" order="2" after="s01" -->
## Le mettre en place

1. Sur l'ordinateur : Corral, écran **Téléphone** (ou la commande *Corral : Téléphone*). Choisissez comment le téléphone rejoint cet ordinateur, puis **Activer**.
2. Scannez le QR code avec l'appareil photo du téléphone, ou ouvrez l'adresse et tapez le code.
3. VS Code demande s'il faut autoriser ce téléphone. Répondez-y.
4. Dans le navigateur du téléphone, **Sur l'écran d'accueil**. Sur iPhone, l'application installée a sa propre mémoire : reliez-la avec un code à elle, par **Relier un téléphone**.

| Moyen | D'où | Ordinateur éteint | À savoir |
|---|---|---|---|
| **Tailscale** (conseillé) | de partout | oui | l'application gratuite des deux côtés, même compte, avec les certificats HTTPS activés dans sa console ; Corral lance `tailscale serve` sur le port 8443 |
| **Mon adresse** | de partout | oui | une adresse https qui mène à `http://127.0.0.1:7717` : tunnel Cloudflare, proxy inverse. Qui gère le tunnel peut lire ce qui passe |
| **Même Wi-Fi** | sur place | non | rien à installer ; le navigateur avertit une fois pour le certificat de cet ordinateur |

VS Code doit être ouvert avec l'espace de travail : Corral tourne dedans. Une seule fenêtre à la fois sert le téléphone.
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="Ce qu'on y trouve" order="3" after="s02" -->
## Ce qu'on y trouve

- **Tous les écrans de Corral**, et les tableaux et graphes des plugins. Ce que VS Code demanderait (une confirmation, un nom, un choix, un dossier de l'ordinateur) s'affiche sur le téléphone qui a agi. Un fichier s'ouvre sur le téléphone et s'enregistre, sauf s'il a changé entre-temps sur l'ordinateur.
- **Surveillance**, aussi sur l'ordinateur : les pipelines et les pull requests ouvertes de toute la flotte. Relancer, annuler, fusionner (le commit affiché, ou rien), et l'état de l'ordinateur. L'écran se relit toutes les deux minutes tant qu'il est ouvert.
- Ce qui n'a de sens que sur l'ordinateur (un terminal de VS Code, une fenêtre, un dossier dans l'explorateur) s'y ouvre, et le téléphone le dit.
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="Ordinateur éteint" order="4" after="s03" -->
## Ordinateur éteint

Seulement pour un téléphone autorisé : **Autoriser, même ordinateur éteint** en le reliant, ou le bouton de l'écran **Téléphone**. Il garde alors, chiffrés, les jetons de forge de la flotte, et parle lui-même aux forges.

| Marche | Attend l'ordinateur | Indisponible |
|---|---|---|
| Surveillance, pipelines et leurs journaux, lancement d'un workflow, pull requests, tickets, versions (lecture), et les plugins qui n'utilisent que la forge (*Runs sur la forge*) | git (commit, synchronisation, publication, branches), commandes `corral`, scripts, plugins qui utilisent l'ordinateur : mis dans une liste, proposés à son retour, cochés un par un | le coffre, les fichiers, les réglages |

Les autres écrans montrent le dernier état connu. Avec un `corral.policy.json`, le téléphone seul ne fait que lire : rôles et approbations se vérifient sur l'ordinateur. Un Gitea ou un Forgejo auto-hébergé doit accepter les requêtes venant de pages (`[cors]` dans `app.ini`) ; GitHub et GitLab le font.
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="Sécurité" order="5" after="s04" -->
## Sécurité

- Un téléphone entre avec un code (10 caractères, 5 minutes, 5 essais, une fois) **et** une réponse donnée dans VS Code. Il reçoit un jeton à lui ; l'ordinateur n'en garde que le SHA-256.
- Rien n'est servi en http simple hors de cet ordinateur.
- Un téléphone ne peut ni en faire entrer un autre, ni se donner plus de droits : cela se fait sur l'ordinateur.
- Une valeur du coffre ne s'affiche que sur l'écran qui l'a demandée. Le coffre, sa phrase de passe et ses valeurs ne sont jamais gardés sur le téléphone.
- Ordinateur éteint, un plugin tourne dans un worker sans réseau ni stockage ; il n'atteint la forge que par Corral, pour les dépôts de la flotte.
- **Téléphone perdu** : écran **Téléphone**, **Retirer** : sa session se ferme aussitôt. S'il était autorisé ordinateur éteint, révoquez aussi le jeton, sur la forge.
<!-- corral:section:end id="s05" -->
