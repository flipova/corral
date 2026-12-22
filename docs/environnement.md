# corral.env

`corral.env` porte la configuration de l'espace de travail, au format dotenv (`CLÉ=valeur`). Il vit dans le dossier de départ, est ignoré par git et se partage avec la CLI.

## L'écran Environnement

Les 61 clés connues sont groupées : **Forge**, **Espace de travail**, **Gouvernance**, **Runners**, **Suivi des tickets**, **Documentation**, **Audit**, **Assistant**, puis les clés inconnues sous **Autres clés**. Pour chacune :

- sa **source** : `corral.env`, une variable d'environnement du processus (qui l'emporte), la valeur par défaut, ou non définie ;
- sa description et un lien d'aide quand il existe ;
- un champ de saisie (enregistré à la sortie du champ) ou, pour une clé sensible (jeton, mot de passe, clé), un bouton qui ouvre une saisie masquée. La valeur d'une clé sensible n'est jamais réaffichée.

Le premier enregistrement crée le fichier. Les valeurs sont écrites entre guillemets si besoin et le reste du fichier est conservé tel quel.

## Où obtenir une clé

À côté de chaque clé qui s'obtient ailleurs (jetons de forge, clés des modèles d'IA, réglages des connecteurs, jetons des destinations du coffre), un lien **Où l'obtenir** ouvre la bonne page. Tous ces liens sont dans un seul fichier, `data/where-to-get.json` de l'extension (sections `env`, `ai`, `forge`, `connectors`, `plugins`) : le tenir à jour est une seule modification.

## Créé dès que des valeurs sont connues

Un dossier de départ sans `corral.env` en reçoit un dès que Corral peut dire quelque chose, avec un avis à l'écran :

| Clé | D'où elle vient |
|---|---|
| `CORRAL_ORG`, `CORRAL_HOST`, `CORRAL_STARTER_REPO` | le remote git du dossier de départ |
| `CORRAL_FORGE` | l'hôte, s'il est connu (github.com, gitlab.com, codeberg.org, gitea.com) |
| `CORRAL_GIT_PROTOCOL` | `ssh` ou `https`, selon ce même remote |
| `CORRAL_OWNER` | `@` et le compte connecté à la forge |
| `CORRAL_LICENSE_HOLDER` | le nom de `legal/profile.json` |
| `CORRAL_ASSETS` | le pack d'assets trouvé |

Jamais un secret, jamais une supposition : une clé que rien ne permet de connaître reste absente. Ensuite, **Détecter les valeurs** (ou `corral env detect`) complète le fichier avec les clés qu'il ne définit pas encore, sans jamais remplacer une valeur.

## Les clés essentielles

| Clé | Rôle |
|---|---|
| `CORRAL_HOST` | l'hôte de la forge (par défaut celui de l'origine du dossier de départ, sinon github.com) |
| `CORRAL_ORG` | organisation, groupe ou utilisateur des dépôts de `repos.txt` |
| `CORRAL_GIT_PROTOCOL` | `https` (par défaut) ou `ssh` pour cloner |
| `CORRAL_OWNER` | propriétaire du code (CODEOWNERS, licence) |
| `CORRAL_WORKSPACE` | dossier des clones, relatif au dossier de départ (par défaut : son parent) |
| `CORRAL_VAULT_KEY` | phrase de passe du coffre, à mettre plutôt dans l'environnement du système |

Les descriptions des clés sont reprises de l'ancienne CLI et restent en anglais.

## En commandes

```
corral env              # les clés définies
corral env state        # toutes les clés et leur source
corral env set CORRAL_ORG flipova
corral env set GITHUB_TOKEN        # clé sensible : la valeur est demandée
corral env unset CORRAL_LICENSE
corral env edit
```
