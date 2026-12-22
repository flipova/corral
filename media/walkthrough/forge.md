# La forge

Corral fonctionne avec **GitHub** (github.com et Enterprise), **GitLab** (gitlab.com et auto-hébergé), **Gitea** et **Forgejo** (Codeberg compris). Il passe par l'API de la forge : aucune CLI de forge n'est nécessaire.

| Réglage dans corral.env | Rôle |
|---|---|
| `CORRAL_HOST` | l'hôte de la forge (par défaut celui de l'origine du dossier de départ, sinon github.com) |
| `CORRAL_ORG` | l'organisation, le groupe ou l'utilisateur |
| `CORRAL_FORGE` | github, gitlab, gitea ou forgejo, si l'hôte ne suffit pas à le deviner |
| `CORRAL_API_URL` | l'adresse de l'API quand elle est ailleurs |
| `CORRAL_GIT_PROTOCOL` | https (par défaut) ou ssh pour cloner |

**Se connecter** propose de saisir un jeton (gardé dans le stockage secret de VS Code), d'ouvrir la page de création de jeton de la forge avec les bons droits, ou, sur GitHub, de passer par GitHub CLI s'il est installé.
