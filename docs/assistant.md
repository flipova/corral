[![Translate](https://img.shields.io/badge/translate-this_page-555?style=flat-square&logo=googletranslate&logoColor=white)](https://translate.google.com/translate?sl=auto&u=https%3A%2F%2Fgithub.com%2Fflipova%2Fcorral%2Fblob%2Fmain%2Fdocs%2Fassistant.md)

# Assistant

The **Assistant** screen (Tools group) answers questions and does tasks with the commands of Corral. `corral ai "…"` asks a question from the terminal.

## The model

| Setting | Where |
|---|---|
| Provider | `CORRAL_AI_PROVIDER` in `corral.env`, else the first of `selected` in `corral.ai.json` |
| Model | `CORRAL_AI_MODEL`, else `selected` in `corral.ai.json` |
| Address of an OpenAI-compatible API | `CORRAL_AI_URL` |
| Key | environment (`ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`… or `CORRAL_AI_KEY`), else **Set the key** (kept by VS Code, never in a file) |

Providers: Anthropic, Google Gemini, OpenAI, Mistral, Groq, OpenRouter, DeepSeek, Together, xAI, and any OpenAI-compatible API. Choosing a model in the screen updates `corral.ai.json`.

## What it knows and what it does

With **Corral context**, the assistant receives the state of the workspace (repositories, branches, changes), the current repository and the list of commands. It acts through tools:

| Tool | Role |
|---|---|
| `corral` | runs a Corral command; those that change something wait for your confirmation |
| `read_file` | reads a file of the workspace |
| `list_files`, `search` | lists and searches the files tracked by git in a repository |
| `use_skill` | loads the instructions of a skill |

**Attach** adds files (text, 200 KB at most each); **Project files** picks tracked files of a repository. Tokens and private keys in attached files are masked before sending.

## Skills

Skills are instructions for language models, in the Agent Skills format: a folder with a `SKILL.md` whose header gives the name and when to use it. Corral finds them in `.claude/skills/`, `.agents/skills/` and `skills/` of the starter folder and of each repository; **New** (or `corral skill new <name> --repo <repository> --place <folder>`) writes one in the folder you choose: `.claude/skills` is suggested (Claude Code reads it), `.agents/skills`, `skills` or another folder of the repository; another folder is added to the `corral.skillFolders` setting to be read again. The assistant knows their name and description, and loads a skill when it applies. The same files serve Claude Code.
