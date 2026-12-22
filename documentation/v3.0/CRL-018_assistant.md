<!-- corral:section:start id="s01" type="intro" title="Assistant" order="1" after="" -->
# Assistant

L'écran **Assistant** (groupe Outils) répond aux questions et fait les tâches avec les commandes de Corral. `corral ai "…"` pose une question depuis le terminal.
<!-- corral:section:end id="s01" -->

<!-- corral:section:start id="s02" type="section" title="Le modèle" order="2" after="s01" -->
## Le modèle

| Réglage | Où |
|---|---|
| Fournisseur | `CORRAL_AI_PROVIDER` de `corral.env`, sinon le premier de `selected` dans `corral.ai.json` |
| Modèle | `CORRAL_AI_MODEL`, sinon `selected` de `corral.ai.json` |
| Adresse d'une API compatible OpenAI | `CORRAL_AI_URL` |
| Clé | environnement (`ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`… ou `CORRAL_AI_KEY`), sinon **Définir la clé** (gardée par VS Code, jamais dans un fichier) |

Fournisseurs : Anthropic, Google Gemini, OpenAI, Mistral, Groq, OpenRouter, DeepSeek, Together, xAI, et toute API compatible OpenAI. Choisir un modèle dans l'écran met à jour `corral.ai.json`.
<!-- corral:section:end id="s02" -->

<!-- corral:section:start id="s03" type="section" title="Ce qu'il sait et ce qu'il fait" order="3" after="s02" -->
## Ce qu'il sait et ce qu'il fait

Avec **Contexte Corral**, l'assistant reçoit l'état de l'espace de travail (dépôts, branches, modifications), le dépôt courant et la liste des commandes. Il agit par des outils :

| Outil | Rôle |
|---|---|
| `corral` | lance une commande Corral ; celles qui modifient quelque chose attendent votre confirmation |
| `read_file` | lit un fichier de l'espace de travail |
| `list_files`, `search` | liste et cherche dans les fichiers suivis par git d'un dépôt |
| `use_skill` | charge les instructions d'un skill |

**Joindre** ajoute des fichiers (texte, 200 Ko au plus chacun) ; **Fichiers du projet** choisit des fichiers suivis d'un dépôt. Les jetons et clés privées des fichiers joints sont masqués avant l'envoi.
<!-- corral:section:end id="s03" -->

<!-- corral:section:start id="s04" type="section" title="Skills" order="4" after="s03" -->
## Skills

Les skills sont des instructions pour modèles de langage, au format Agent Skills : un dossier avec un `SKILL.md` dont l'en-tête donne le nom et quand l'utiliser. Corral les trouve dans `.claude/skills/`, `.agents/skills/` et `skills/` du dossier de départ et de chaque dépôt ; **Nouveau** (ou `corral skill new <nom> --repo <dépôt> --place <dossier>`) en écrit un dans le dossier que vous choisissez : `.claude/skills` est suggéré (Claude Code le lit), `.agents/skills`, `skills` ou un autre dossier du dépôt ; un autre dossier est ajouté au réglage `corral.skillFolders` pour être relu. L'assistant connaît leur nom et leur description, et charge un skill quand il s'applique. Les mêmes fichiers servent à Claude Code.
<!-- corral:section:end id="s04" -->
