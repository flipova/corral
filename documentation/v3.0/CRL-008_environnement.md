<!-- corral:section:start id="s01" type="intro" title="corral.env" order="1" after="" -->
# corral.env

`corral.env` porte ce que cet espace de travail règle **différemment**, au format dotenv (`CLÉ=valeur`). Il vit dans le dossier de départ et est ignoré par git. La plupart des espaces de travail ont besoin de deux ou trois lignes, ou d'aucune.

Chaque réglage a une seule place :

| Quoi | Sa place |
|---|---|
| organisation, hôte, type de forge, protocole, nom du dépôt de départ | le remote git du dossier de départ (une clé de `corral.env` le remplace) |
| fournisseur et modèle de l'assistant | `corral.ai.json` |
| titulaire des droits | `legal/profile.json` |
| rôles, types de travail, licences permises, plugins | `corral.policy.json`, `corral.work.json`, `corral.licenses.json`, `corral.plugins.json` |
| étiquettes des runners, adresse d'audit, langue des documents, fetch périodique | les réglages de VS Code (`corral.*`) |
| jetons et clés | le stockage secret de VS Code, ou le coffre |
| tout le reste de l'espace de travail | `corral.env` |

Une valeur est cherchée dans cet ordre : l'environnement du système, `corral.env`, le remote git, la valeur par défaut.

**Nettoyer** (écran Environnement, ou `corral env clean`) retire de `corral.env` ce qui y est pour rien : les clés de l'ancienne CLI que rien ne lit, les valeurs que donnent déjà le remote git ou le défaut, et celles dont la place est ailleurs, écrites d'abord à cette place. Tout est montré avant, l'ancien fichier est gardé dans `.corral/out/backups/env`, et les réglages en vigueur restent les mêmes.
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="L'écran Environnement" order="2" after="s01" -->
## L'écran Environnement

Les clés utilisées sont groupées : **Forge**, **Espace de travail**, **Gouvernance**, **Documentation**, **Assistant**, puis celles que Corral ne connaît pas sous **Autres clés** (un plugin peut les lire). Les clés retirées encore présentes dans le fichier viennent en premier, sous **À nettoyer**. Pour chacune :

- sa **source** : `corral.env`, une variable d'environnement du processus (qui l'emporte), le remote git, la valeur par défaut, ou non définie ;
- sa description et un lien d'aide quand il existe ;
- un champ de saisie (enregistré à la sortie du champ) ou, pour une clé sensible (jeton, mot de passe, clé), un bouton qui ouvre une saisie masquée. La valeur d'une clé sensible n'est jamais réaffichée.

Le premier enregistrement crée le fichier. Les valeurs sont écrites entre guillemets si besoin et le reste du fichier est conservé tel quel.
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="Où obtenir une clé" order="3" after="s02" -->
## Où obtenir une clé

À côté de chaque clé qui s'obtient ailleurs (jetons de forge, clés des modèles d'IA, réglages des connecteurs, jetons des destinations du coffre), un lien **Où l'obtenir** ouvre la bonne page. Tous ces liens sont dans un seul fichier, `data/where-to-get.json` de l'extension (sections `env`, `ai`, `forge`, `connectors`, `plugins`) : le tenir à jour est une seule modification.
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="Créé dès que des valeurs sont connues" order="4" after="s03" -->
## Créé dès que des valeurs sont connues

Un dossier de départ sans `corral.env` en reçoit un dès que le compte de la forge est connu, avec `CORRAL_OWNER` (`@` et ce compte). **Détecter les valeurs** (ou `corral env detect`) l'ajoute à un fichier existant. Jamais un secret, jamais une supposition, et aucune copie de ce que dit le remote git : il est lu à chaque fois, il ne peut donc pas être périmé.
<!-- corral:section:end id="s04" -->

<!-- corral:section:start id="s05" type="section" title="Les clés essentielles" order="5" after="s04" -->
## Les clés essentielles

| Clé | Rôle |
|---|---|
| `CORRAL_HOST`, `CORRAL_ORG`, `CORRAL_GIT_PROTOCOL` | l'hôte, l'organisation et la façon de cloner, seulement s'ils diffèrent du remote git du dossier de départ |
| `CORRAL_OWNER` | propriétaire du code (CODEOWNERS, licence) |
| `CORRAL_WORKSPACE` | dossier des clones, relatif au dossier de départ (par défaut : son parent) |
| `CORRAL_VAULT_KEY` | phrase de passe du coffre, lue seulement dans l'environnement du système |

Les descriptions des clés sont en anglais.
<!-- corral:section:end id="s05" -->

<!-- corral:section:start id="s06" type="section" title="Quelles clés lit le code" order="6" after="s05" -->
## Quelles clés lit le code

`corral env scan` (`--repo <nom>` pour un seul dépôt) cherche dans le code des clones : chaque clé lue, avec le fichier et la ligne, et si le coffre l'a quand il est ouvert ; puis les clés du coffre trouvées ni dans le code ni dans les pipelines. Il connaît les façons de chaque langage (`process.env.X`, `import.meta.env.X`, `Deno.env.get("X")`, `os.getenv`, `os.Getenv`, `env::var`, `ENV["X"]`, `${X}` dans un fichier compose, `env(X)` dans `config.toml`…) et les fonctions propres à un projet (`requireEnv("X")`). Rien n'est lancé ni envoyé : c'est un `git grep`, ce que git ignore reste dehors.

Un nom construit pendant l'exécution ne peut pas être trouvé. Quand son début est écrit (`` `VITE_${name}` ``), ce début est donné ; sinon c'est l'endroit, pour que vous puissiez regarder.
<!-- corral:section:end id="s06" -->

<!-- corral:section:start id="s07" type="section" title="En commandes" order="7" after="s06" -->
## En commandes

```
corral env              # les clés définies
corral env state        # toutes les clés et leur source
corral env set CORRAL_ORG flipova
corral env set GITHUB_TOKEN        # clé sensible : la valeur est demandée
corral env unset CORRAL_LICENSE
corral env clean             # ce qui y est pour rien, montré d'abord
corral env edit
```
<!-- corral:section:end id="s07" -->
