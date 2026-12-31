'use strict';
/**
 * The `corral …` command line of the extension: the mini terminal of the panel and the « Corral » terminal of VS Code
 * both run it. Each command does what a screen of the extension does, through the same services (`ctx.api`), with the
 * same confirmations. Parsing and help live here; the work lives in the host.
 *
 * Rules kept from the CLI, and weaknesses not kept:
 *  - a secret value is never taken from the command line (it would stay in the history): it is always asked, hidden;
 *  - anything that writes says what it will do and asks first (no `--confirm <repo>` to type);
 *  - nothing runs in the background: one command at a time, cancellable, its output in the panel.
 */

function tokenize(line) {
  const out = [];
  let cur = '', quote = '', any = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = '';
      else if (ch === '\\' && quote === '"' && i + 1 < line.length) cur += line[++i];
      else cur += ch;
    } else if (ch === '"' || ch === "'") { quote = ch; any = true; }
    else if (/\s/.test(ch)) { if (cur || any) out.push(cur); cur = ''; any = false; }
    else if (ch === '\\' && i + 1 < line.length) { cur += line[++i]; any = true; }
    else { cur += ch; any = true; }
  }
  if (quote) throw Error('Unclosed quote.');
  if (cur || any) out.push(cur);
  return out;
}

/** Positional words, --flags (with a value unless boolean) and what follows `--`. */
function parseArgs(tokens, booleans = []) {
  const args = { _: [], flags: {}, rest: [] };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === '--') { args.rest = tokens.slice(i + 1); break; }
    if (/^--[a-z][a-z0-9-]*$/.test(t)) {
      const name = t.slice(2);
      if (booleans.includes(name) || i + 1 >= tokens.length || tokens[i + 1].startsWith('--')) args.flags[name] = true;
      else args.flags[name] = tokens[++i];
    } else if (/^--[a-z][a-z0-9-]*=/.test(t)) {
      const at = t.indexOf('=');
      args.flags[t.slice(2, at)] = t.slice(at + 1);
    } else args._.push(t);
  }
  return args;
}

const environments = require('./environments.cjs');

/**
 * The commands: `words` is the command path, `use` the arguments shown in the help, `bool` the flags without value,
 * `api` the host function that does the work. `screen` names the screen that does the same thing.
 */
const COMMANDS = [
  { words: ['help'], use: '[command]', bool: [], api: 'help', screen: 'commands', en: 'Commands, or the help of one.', fr: 'Les commandes, ou l’aide de l’une d’elles.' },
  { words: ['status'], use: '', api: 'fleetStatus', screen: 'fleet', en: 'The fleet: every repository of repos.txt, cloned or not, its branch and its state.', fr: 'La flotte : chaque dépôt de repos.txt, cloné ou non, sa branche et son état.' },
  { words: ['repos', 'list'], use: '', api: 'fleetStatus', screen: 'fleet', en: 'Same as `corral status`.', fr: 'Comme `corral status`.' },
  { words: ['repos', 'bulk'], use: '<on|off|remove|clone|fetch|pull|check|folder|prune|overwrite> <name>…', api: 'reposBulk', screen: 'fleet', en: 'One action on several repositories at once.', fr: 'Une action sur plusieurs dépôts à la fois.' },
  { words: ['repos', 'overwrite'], use: '[name]… [--with origin|local] [--default-branch]', bool: ['default-branch'], api: 'reposOverwrite', screen: 'fleet', en: 'One side replaces the other, on the named repositories or on every enabled clone that differs: --with origin (the local branch becomes origin’s) or --with local (origin gets the local branch, force-with-lease). Shown first, confirmed once, the replaced side kept in corral-backup/. The default branch of origin is only replaced with --default-branch.', fr: 'Un côté remplace l’autre, sur les dépôts nommés ou sur chaque clone activé qui diffère : --with origin (la branche locale devient celle d’origin) ou --with local (origin reçoit la branche locale, force-with-lease). Montré d’abord, confirmé une fois, le côté remplacé gardé dans corral-backup/. La branche par défaut d’origin n’est remplacée qu’avec --default-branch.' },
  { words: ['repos', 'add'], use: '<name> [--no-clone]', bool: ['no-clone'], api: 'reposAdd', screen: 'fleet', en: 'Add a repository to repos.txt, then clone it or import the existing local folder (review first).', fr: 'Ajouter un dépôt à repos.txt, puis le cloner ou importer le dossier local (aperçu d’abord).' },
  { words: ['repos', 'rm'], use: '<name>', api: 'reposRemove', screen: 'fleet', en: 'Remove a repository from repos.txt (the folder stays).', fr: 'Retirer un dépôt de repos.txt (le dossier reste).' },
  { words: ['repos', 'delete'], use: '[name | host/org/name]… [--local | --remote] [--no-archive]', bool: ['local', 'remote', 'no-archive'], api: 'reposDelete', screen: 'fleet', en: 'Delete repositories: the folder (to the trash), the repository on the forge, or both. The history is archived first, and the name is typed again. Each one where it lives: GitHub, GitLab, Gitea, Forgejo, several at once. Without a name: tick them.', fr: 'Supprimer des dépôts : le dossier (vers la corbeille), le dépôt sur la forge, ou les deux. L’historique est archivé d’abord, et le nom est retapé. Chacun là où il vit : GitHub, GitLab, Gitea, Forgejo, plusieurs à la fois. Sans nom : les cocher.' },
  { words: ['repos', 'on'], use: '<name>', api: 'reposOn', screen: 'fleet', en: 'Enable a repository.', fr: 'Activer un dépôt.' },
  { words: ['repos', 'off'], use: '<name>', api: 'reposOff', screen: 'fleet', en: 'Disable a repository (kept as a comment).', fr: 'Désactiver un dépôt (gardé en commentaire).' },
  { words: ['repos', 'up'], use: '<name>', api: 'reposUp', screen: 'fleet', en: 'Move a repository one line up.', fr: 'Monter un dépôt d’une ligne.' },
  { words: ['repos', 'down'], use: '<name>', api: 'reposDown', screen: 'fleet', en: 'Move a repository one line down.', fr: 'Descendre un dépôt d’une ligne.' },
  { words: ['repos', 'edit'], use: '', api: 'reposEdit', screen: 'fleet', en: 'Open repos.txt in the editor.', fr: 'Ouvrir repos.txt dans l’éditeur.' },
  { words: ['repos', 'strays'], use: '', api: 'reposStrays', screen: 'fleet', en: 'Clones of the workspace that repos.txt does not list.', fr: 'Clones de l’espace de travail absents de repos.txt.' },
  { words: ['repos', 'remote'], use: '[--all]', bool: ['all'], api: 'reposRemote', screen: 'fleet', en: 'The repositories of the namespace on the forge and of the other forges of the clones, that repos.txt does not list (--all: archived too).', fr: 'Les dépôts de l’espace de noms sur la forge et des autres forges des clones, que repos.txt ne liste pas (--all : archivés compris).' },
  { words: ['branch', 'list'], use: '--repo <name>', api: 'branchList', screen: 'branches', en: 'Branches of a repository: tracking, position against the default branch, merged or not.', fr: 'Les branches d’un dépôt : suivi, position par rapport à la branche par défaut, fusionnées ou non.' },
  { words: ['branch', 'new'], use: '<name> --repo <name> [--from <base>]', api: 'branchNew', screen: 'branches', en: 'Create a branch and switch to it.', fr: 'Créer une branche et l’activer.' },
  { words: ['branch', 'switch'], use: '<name> --repo <name>', api: 'branchSwitch', screen: 'branches', en: 'Switch to a branch (a branch only on the forge is checked out and tracked).', fr: 'Activer une branche (une branche seulement sur la forge est récupérée et suivie).' },
  { words: ['branch', 'delete'], use: '<name> --repo <name>', api: 'branchDelete', screen: 'branches', en: 'Delete a local branch (an unmerged one asks first, with what would be lost).', fr: 'Supprimer une branche locale (une branche non fusionnée demande d’abord, avec ce qui serait perdu).' },
  { words: ['branch', 'prune'], use: '--repo <name>', api: 'branchPrune', screen: 'branches', en: 'Delete the local branches already merged into the default branch.', fr: 'Supprimer les branches locales déjà fusionnées dans la branche par défaut.' },
  { words: ['release', 'prepare'], use: '--repo <name>', api: 'releasePrepare', screen: 'releases', en: 'Commit, publish, review, merge and clean up before a release (confirmation required).', fr: 'Commit, publication, PR, fusion et nettoyage avant une release (confirmation requise).' },
  { words: ['release', 'info'], use: '--repo <name>', api: 'releaseInfo', screen: 'releases', en: 'Latest version, commits since, the advised next version.', fr: 'Dernière version, commits depuis, prochaine version conseillée.' },
  { words: ['docs', 'list'], use: '--repo <name>', api: 'docsList', screen: 'docs', en: 'Documents of a repository, by version, with their zones left to fill.', fr: 'Les documents d’un dépôt, par version, avec leurs zones restant à remplir.' },
  { words: ['docs', 'new'], use: '--repo <name> [--template NN|blank] [--ref PREFIX-NNN] [--title <text>]', api: 'docsNew', screen: 'docs', en: 'Create a document from a template of the assets pack.', fr: 'Créer un document depuis un modèle du pack d’assets.' },
  { words: ['docs', 'fields'], use: '--repo <name> --ref PREFIX-NNN', api: 'docsFields', screen: 'docs', en: 'The zones left to fill in a document.', fr: 'Les zones restant à remplir dans un document.' },
  { words: ['docs', 'consolidate'], use: '--repo <name> [--audience internal|team|audit|public] [--pdf]', bool: ['pdf'], api: 'docsConsolidate', screen: 'docs', en: 'Assemble the documents of a repository into .corral/out/docs/<repo> (md, html with the brand, pdf).', fr: 'Assembler les documents d’un dépôt dans .corral/out/docs/<dépôt> (md, html à la charte, pdf).' },
  { words: ['out'], use: '', api: 'outList', screen: 'outputs', en: 'What the output folder (.corral/out) holds.', fr: 'Ce que contient le dossier des sorties (.corral/out).' },
  { words: ['docs', 'pack'], use: '', api: 'docsPack', screen: 'docs', en: 'Where the assets pack is and what it holds.', fr: 'Où est le pack d’assets et ce qu’il contient.' },
  { words: ['docs', 'pack', 'create'], use: '', api: 'docsPackCreate', screen: 'docs', en: 'Create an assets pack the tool accepts (on the forge or locally).', fr: 'Créer un pack d’assets conforme à l’outil (sur la forge ou en local).' },
  { words: ['new-workspace'], use: '', api: 'newWorkspace', screen: 'home', en: 'Set up a workspace from nothing: folder, forge, organization, starter folder, then its repositories.', fr: 'Mettre en place un espace de travail de zéro : dossier, forge, organisation, dossier de départ, puis ses dépôts.' },
  { words: ['starter', 'publish'], use: '', api: 'starterPublish', screen: 'home', en: 'Put the starter folder on the forge: private repository, first commit, push (corral.env and the vault stay here).', fr: 'Mettre le dossier de départ sur la forge : dépôt privé, premier commit, envoi (corral.env et le coffre restent ici).' },
  { words: ['repos', 'pick'], use: '', api: 'reposPick', screen: 'fleet', en: 'Tick the repositories of the forge to add to repos.txt.', fr: 'Cocher les dépôts de la forge à ajouter à repos.txt.' },
  { words: ['init-workspace'], use: '', api: 'initWorkspace', screen: 'home', en: 'Set up a workspace from the URL of a starter repository: clone it, clone the fleet, open the workspace.', fr: 'Mettre en place un espace de travail depuis l’URL d’un dépôt de départ : le cloner, cloner la flotte, ouvrir l’espace de travail.' },
  { words: ['unlock'], use: '--repo <name>', api: 'unlock', screen: 'fleet', en: 'Remove a git index.lock left behind by a crashed git (after a check of its age and a confirmation).', fr: 'Supprimer un index.lock laissé par un git interrompu (après vérification de son âge et confirmation).' },
  { words: ['forge'], use: '', api: 'forgeStatus', screen: 'home', en: 'Which forge (GitHub, GitLab, Gitea, Forgejo), which namespace, connected or not.', fr: 'Quelle forge (GitHub, GitLab, Gitea, Forgejo), quel espace de noms, connecté ou non.' },
  { words: ['forge', 'login'], use: '', api: 'forgeLogin', screen: 'home', en: 'Store an access token for the forge (hidden prompt), or sign in with GitHub CLI.', fr: 'Enregistrer un jeton d’accès pour la forge (saisie masquée), ou se connecter avec GitHub CLI.' },
  { words: ['forge', 'logout'], use: '', api: 'forgeLogout', screen: 'home', en: 'Forget the token stored for the forge.', fr: 'Oublier le jeton enregistré pour la forge.' },
  { words: ['clone'], use: '<name>', api: 'clone', screen: 'fleet', en: 'Clone a repository or attach and publish an existing local folder after review.', fr: 'Cloner un dépôt ou rattacher et publier un dossier local existant après vérification.' },
  { words: ['bootstrap'], use: '', api: 'bootstrap', screen: 'fleet', en: 'Clone every enabled repository that is missing, and write the VS Code workspace file.', fr: 'Cloner chaque dépôt activé qui manque, et écrire le fichier d’espace de travail VS Code.' },
  { words: ['fetch'], use: '[--repo <name>]', api: 'fleetFetch', screen: 'fleet', en: 'git fetch --prune --force, everywhere (a tag moved on the forge replaces the local one).', fr: 'git fetch --prune --force, partout (un tag déplacé sur la forge remplace le local).' },
  { words: ['main'], use: '[--repo <name>] [--yes]', api: 'fleetMain', screen: 'fleet', en: 'Every clone back on its default branch (main), forward to origin; a clone with local changes is left as it is.', fr: 'Chaque clone revient sur sa branche par défaut (main), avancé jusqu’à origin ; un clone avec des modifications locales reste tel quel.' },
  { words: ['pull'], use: '[--repo <name>]', api: 'fleetPull', screen: 'fleet', en: 'git pull --ff-only, everywhere (never a merge).', fr: 'git pull --ff-only, partout (jamais de fusion).' },
  { words: ['exec'], use: '-- <git arguments>', api: 'fleetExec', screen: 'fleet', en: 'Run `git <arguments>` in every cloned repository (read-only commands run at once, others ask).', fr: 'Lancer `git <arguments>` dans chaque dépôt cloné (lecture seule : aussitôt ; sinon : confirmation).' },
  { words: ['init'], use: '<name> [--public]', bool: ['public'], api: 'initRepo', screen: 'fleet', en: 'Create a repository on the forge (private unless --public), list it, clone it, add the starter files.', fr: 'Créer un dépôt sur la forge (privé sauf --public), l’ajouter, le cloner, poser les fichiers de base.' },
  { words: ['setup'], use: '[--repo <name>]', api: 'setup', screen: 'guide', en: 'The guided setup: workspace, clones, then the conformity of each repository.', fr: 'La mise en place guidée : espace de travail, clones, puis conformité de chaque dépôt.' },
  { words: ['doctor'], use: '', api: 'doctor', screen: 'conformity', en: 'Conformity of the whole fleet, one line per repository.', fr: 'Conformité de toute la flotte, une ligne par dépôt.' },
  { words: ['conform'], use: '--repo <name> [--fix]', bool: ['fix'], api: 'conform', screen: 'conformity', en: 'The checklist of one repository; --fix proposes the missing files (preview first).', fr: 'La liste de contrôle d’un dépôt ; --fix propose les fichiers manquants (aperçu d’abord).' },
  { words: ['env'], use: '', api: 'envState', screen: 'env', en: 'corral.env: every key, its value (masked when secret) and where it comes from.', fr: 'corral.env : chaque clé, sa valeur (masquée si secrète) et sa provenance.' },
  { words: ['env', 'state'], use: '', api: 'envState', screen: 'env', en: 'Same as `corral env`.', fr: 'Comme `corral env`.' },
  { words: ['ai'], use: '<question>', api: 'ai', screen: 'assistant', en: 'Ask the assistant (it can run corral commands; those that change something are confirmed).', fr: 'Demander à l’assistant (il peut lancer des commandes corral ; celles qui modifient quelque chose sont confirmées).' },
  { words: ['skill', 'list'], use: '', api: 'skillList', screen: 'assistant', en: 'The skills for language models found in the starter folder and the repositories.', fr: 'Les skills pour modèles de langage trouvés dans le dossier de départ et les dépôts.' },
  { words: ['skill', 'new'], use: '<name> [--repo name] [--place folder] [--description text]', api: 'skillNew', screen: 'assistant', en: 'Write a new skill in the folder you choose (suggested: .claude/skills/<name>/SKILL.md).', fr: 'Écrire un nouveau skill dans le dossier choisi (suggéré : .claude/skills/<nom>/SKILL.md).' },
  { words: ['deps', 'registry'], use: '[--repo <name>] [--scope @org]', api: 'depsRegistry', screen: 'fleet', en: 'Packages of the organization from the npm registry of the forge (GitHub Packages, GitLab, Gitea, Forgejo): git dependencies become versions, their git URLs kept in corral.gitFallback (the pipeline falls back to them), .npmrc reads NODE_AUTH_TOKEN.', fr: 'Paquets de l’organisation depuis GitHub Packages : les dépendances git deviennent des versions, leurs URL git gardées dans corral.gitFallback (le pipeline y revient au besoin), .npmrc lit NODE_AUTH_TOKEN.' },
  { words: ['deps', 'git'], use: '[--repo <name>]', api: 'depsGit', screen: 'fleet', en: 'The dependencies of corral.gitFallback back on their git URL.', fr: 'Les dépendances de corral.gitFallback de retour sur leur URL git.' },
  { words: ['deps', 'bots'], use: '[--repo <name>] [--scope @org]', api: 'depsBots', screen: 'fleet', en: 'A .github/dependabot.yml that does not pile up: weekly, minor and patch grouped, 3 open pull requests, a cooldown, the private registries.', fr: 'Un .github/dependabot.yml qui ne s’accumule pas : hebdomadaire, mineures et correctifs groupés, 3 pull requests ouvertes, un délai d’attente, les registres privés.' },
  { words: ['deps', 'tidy'], use: '[--repo <name>] [--days 7]', api: 'depsTidy', screen: 'fleet', en: 'The update bot pull requests: superseded ones closed, ones failing for more than N days closed (the next version comes back), branches of merged or closed ones deleted.', fr: 'Les pull requests des bots de mise à jour : les remplacées fermées, celles en échec depuis plus de N jours fermées (la version suivante revient), les branches des fusionnées ou fermées supprimées.' },
  { words: ['deps', 'publish'], use: '[--repo <name>] [--scope @org]', api: 'depsPublish', screen: 'fleet', en: 'The fields that publish a library of the scope to the npm registry of the forge (publishConfig, repository).', fr: 'Les champs qui publient une bibliothèque du scope sur GitHub Packages (publishConfig, repository).' },
  { words: ['ci', 'upgrade'], use: '[--repo <name>]', api: 'ciUpgrade', screen: 'ci', en: 'Rewrite ci/ci.yml of version 1 or 2 in version 3 (tracks): the change is shown first; every cloned repository without --repo.', fr: 'Réécrire ci/ci.yml de version 1 ou 2 en version 3 (pistes) : le changement est montré d’abord ; tous les dépôts clonés sans --repo.' },
  { words: ['plugin', 'list'], use: '', api: 'pluginList', screen: 'plugins', en: 'The plugins: built-in and of the starter folder, their state.', fr: 'Les plugins : intégrés et du dossier de départ, leur état.' },
  { words: ['plugin', 'enable'], use: '<id>', api: 'pluginEnable', screen: 'plugins', en: 'Enable a plugin (or approve its new files): its permissions are shown first.', fr: 'Activer un plugin (ou approuver ses nouveaux fichiers) : ses permissions sont montrées d’abord.' },
  { words: ['plugin', 'remove'], use: '<id>', api: 'pluginRemove', screen: 'plugins', en: 'Remove a plugin of the starter folder (its folder goes to the backups).', fr: 'Retirer un plugin du dossier de départ (son dossier part dans les sauvegardes).' },
  { words: ['plugin', 'disable'], use: '<id>', api: 'pluginDisable', screen: 'plugins', en: 'Disable a plugin.', fr: 'Désactiver un plugin.' },
  { words: ['plugin', 'run'], use: '<id> <command> [--arg value]', api: 'pluginRun', screen: 'plugins', en: 'Run a command of a plugin.', fr: 'Lancer une commande d’un plugin.' },
  { words: ['plugin', 'new'], use: '<id> [--name text]', api: 'pluginNew', screen: 'plugins', en: 'Write a new plugin in plugins/ of the starter folder.', fr: 'Écrire un nouveau plugin dans plugins/ du dossier de départ.' },
  { words: ['ecosystem'], use: '[--fix] [--no-open]', api: 'ecosystem', screen: 'fleet', en: 'The map of the ecosystem from repos.deps.txt (one repository per line, [deps=a, b] [kind=…]): checked against repos.txt (same repositories, known dependencies, no cycle), --fix adds missing repositories without dependencies and puts both files in release order; writes ECOSYSTEM.md (Mermaid, release waves) and ecosystem/index.html (mind map, each repository opens on its forge in a new tab) and opens it.', fr: 'La carte de l’écosystème depuis repos.deps.txt (un dépôt par ligne, [deps=a, b] [kind=…]) : vérifiée contre repos.txt (mêmes dépôts, dépendances connues, pas de cycle), --fix ajoute les dépôts manquants sans dépendances et met les deux fichiers dans l’ordre de release ; écrit ECOSYSTEM.md (Mermaid, vagues de release) et ecosystem/index.html (carte mentale, chaque dépôt s’ouvre sur sa forge dans un nouvel onglet) et l’ouvre.' },
  { words: ['plugin', 'library'], use: '', api: 'pluginLibrary', screen: 'plugins', en: 'Fetch (or update) the library of plugins, the public repository corral.pluginsRepository (default flipova/corral.plugins), into the storage of VS Code. Used when no corral.plugins folder is in the workspace or set in corral.pluginsFolder. Plugins are no longer shipped inside the extension.', fr: 'Récupérer (ou mettre à jour) la bibliothèque de plugins, le dépôt public corral.pluginsRepository (flipova/corral.plugins par défaut), dans le stockage de VS Code. Utilisée quand aucun dossier corral.plugins n’est dans l’espace de travail ni réglé dans corral.pluginsFolder. Les plugins ne sont plus livrés dans l’extension.' },
  { words: ['plugin', 'publish'], use: '[--repo <name>] [--only id,id]', api: 'pluginPublish', screen: 'plugins', en: 'Write every plugin (built-in and of the starter) into the public repository of plugins (CORRAL_PLUGINS_REPO, default corral.plugins): plugins/<id>/, catalog.json with versions and SHA-256. Created on the forge and cloned if needed; nothing is committed.', fr: 'Écrire tous les plugins (intégrés et du dossier de départ) dans le dépôt public des plugins (CORRAL_PLUGINS_REPO, corral.plugins par défaut) : plugins/<id>/, catalog.json avec versions et SHA-256. Créé sur la forge et cloné au besoin ; rien n’est commité.' },
  { words: ['plugin', 'install'], use: '<git-url[#plugins/<id>]|folder>', api: 'pluginInstall', screen: 'plugins', en: 'Install a plugin from a Git repository (a repository of plugins: #plugins/<id>, or chosen from its catalog) or a folder, into plugins/ (to commit).', fr: 'Installer un plugin depuis un dépôt Git (un dépôt de plugins : #plugins/<id>, ou choisi dans son catalogue) ou un dossier, dans plugins/ (à commiter).' },
  { words: ['theme'], use: '[auto|light|dark]', api: 'theme', screen: 'home', en: 'The theme of the Corral tab: follow VS Code, light or dark.', fr: 'Le thème de l’onglet Corral : suivre VS Code, clair ou sombre.' },
  { words: ['style'], use: '[organization|corral]', api: 'style', screen: 'home', en: 'Wear the style of the organization (its assets pack) or the style of Corral.', fr: 'Prendre le style de l’organisation (son pack d’assets) ou celui de Corral.' },
  { words: ['env', 'detect'], use: '', api: 'envDetect', screen: 'env', en: 'Write in corral.env what nothing else holds (the owner, from the forge account); never overwrites a value.', fr: 'Écrire dans corral.env ce que rien d’autre ne contient (le propriétaire, d’après le compte de la forge) ; ne remplace jamais une valeur.' },
  { words: ['env', 'scan'], use: '[--repo <name>]', api: 'envScan', screen: 'env', en: 'Search the code of the cloned repositories for the keys it reads (every language), with their place and whether the vault has them; then the keys of the vault found nowhere.', fr: 'Chercher dans le code des dépôts clonés les clés qu’il lit (tous langages), avec leur place et si le coffre les a ; puis les clés du coffre trouvées nulle part.' },
  { words: ['env', 'clean'], use: '', api: 'envClean', screen: 'env', en: 'Take out of corral.env what is there for nothing: unused keys, values the git remote or the default already give, values whose place is another file (moved there). Shown first.', fr: 'Retirer de corral.env ce qui y est pour rien : clés inutilisées, valeurs que donnent déjà le remote git ou le défaut, valeurs dont la place est un autre fichier (déplacées). Montré d’abord.' },
  { words: ['env', 'set'], use: '<KEY> [value]', api: 'envSet', screen: 'env', en: 'Set a key in corral.env (a secret key is always asked, hidden).', fr: 'Définir une clé de corral.env (une clé secrète est toujours demandée, masquée).' },
  { words: ['env', 'unset'], use: '<KEY>', api: 'envUnset', screen: 'env', en: 'Remove a key from corral.env.', fr: 'Retirer une clé de corral.env.' },
  { words: ['env', 'edit'], use: '', api: 'envEdit', screen: 'env', en: 'Open corral.env in the editor.', fr: 'Ouvrir corral.env dans l’éditeur.' },
  { words: ['env', 'path'], use: '', api: 'envPath', screen: 'env', en: 'Where the starter, corral.env, the vault and the clones are.', fr: 'Où sont le dossier de départ, corral.env, le coffre et les clones.' },
  { words: ['vault'], use: '', api: 'vaultList', screen: 'vault', en: 'What the vault holds, per scope (names only).', fr: 'Ce que contient le coffre, par portée (noms seulement).' },
  { words: ['vault', 'list'], use: '', api: 'vaultList', screen: 'vault', en: 'Same as `corral vault`.', fr: 'Comme `corral vault`.' },
  { words: ['vault', 'init'], use: '', api: 'vaultInit', screen: 'vault', en: 'Create the vault (the passphrase is asked twice).', fr: 'Créer le coffre (la phrase de passe est demandée deux fois).' },
  { words: ['vault', 'set'], use: '<KEY> [--env <env>[,<env>…] | all] [--repo <name> | --shared] [--plain]', bool: ['shared', 'plain'], envs: true, api: 'vaultSet', screen: 'vault', en: 'Set a key; its value is asked, hidden (never on the command line). Without --env, the environments are asked.', fr: 'Définir une clé ; sa valeur est demandée, masquée (jamais sur la ligne de commande). Sans --env, les environnements sont demandés.' },
  { words: ['vault', 'undefined'], use: '<KEY> --env <env>[,<env>…] [--repo <name> | --shared] [--off]', bool: ['shared', 'off'], envs: true, api: 'vaultUndefined', screen: 'vault', en: 'Leave a key without a value on purpose in an environment: nobody asks for it any more (--off: expected again).', fr: 'Laisser une clé sans valeur, volontairement, dans un environnement : plus personne ne la demande (--off : de nouveau attendue).' },
  { words: ['vault', 'unset'], use: '<KEY> [--env <env>[,<env>…]] [--repo <name> | --shared]', bool: ['shared'], envs: true, api: 'vaultUnset', screen: 'vault', en: 'Remove a key (one environment, several with commas, or all).', fr: 'Retirer une clé (un environnement, plusieurs séparés par des virgules, ou tous).' },
  { words: ['vault', 'get'], use: '<KEY> [--env <env>] [--repo <name> | --shared] [--reveal]', bool: ['shared', 'reveal'], api: 'vaultGet', screen: 'vault', en: 'Read one key (masked unless --reveal).', fr: 'Lire une clé (masquée sauf --reveal).' },
  { words: ['vault', 'resolve'], use: '[--env <env>] --repo <name>', api: 'vaultResolve', screen: 'vault', en: 'What a repository sees in an environment, and where each value comes from.', fr: 'Ce que voit un dépôt dans un environnement, et la provenance de chaque valeur.' },
  { words: ['vault', 'import'], use: '<file> [--env <env>[,<env>…] | all] [--repo <name> | --shared] [--keep]', bool: ['shared', 'keep'], envs: true, api: 'vaultImport', screen: 'vault', en: 'Import a .env file into the vault, in one or several environments (asked without --env). --keep: a value already there stays. The Vault screen also chooses key by key.', fr: 'Importer un fichier .env dans le coffre, dans un ou plusieurs environnements (demandés sans --env). --keep : une valeur déjà là reste. L’écran Coffre permet aussi de choisir clé par clé.' },
  { words: ['vault', 'export'], use: '[--env <env>] --repo <name>', api: 'vaultExport', screen: 'vault', en: 'Copy `export KEY=…` lines for one repository to the clipboard.', fr: 'Copier dans le presse-papiers les lignes `export CLE=…` d’un dépôt.' },
  { words: ['vault', 'run'], use: '--env <env> --repo <name> -- <command>', api: 'vaultRun', screen: 'vault', en: 'Run a command in the repository with its environment injected (a VS Code terminal).', fr: 'Lancer une commande dans le dépôt avec son environnement injecté (un terminal VS Code).' },
  { words: ['vault', 'doc'], use: '--repo <name>', api: 'vaultDoc', screen: 'vault', en: 'Write the ENVIRONMENT.md of a repository from the vault (names only).', fr: 'Écrire l’ENVIRONMENT.md d’un dépôt depuis le coffre (noms seulement).' },
  { words: ['vault', 'publish'], use: '--repo <name> [--env <env>] [--only KEY,KEY]', api: 'vaultPublish', screen: 'vault', en: 'Send the resolved entries to the CI of the forge (GitHub, GitLab, Gitea, Forgejo: secrets and variables), after a review.', fr: 'Envoyer les entrées résolues vers la CI de la forge (GitHub, GitLab, Gitea, Forgejo : secrets et variables), après relecture.' },
  { words: ['vault', 'export-file'], use: '[<file>]', api: 'vaultExportFile', screen: 'vault', en: 'Export the whole vault to a file protected by a password chosen now (to carry it to another computer).', fr: 'Exporter tout le coffre dans un fichier protégé par un mot de passe choisi maintenant (pour le transporter sur un autre ordinateur).' },
  { words: ['vault', 'import-file'], use: '[<file>] [--mode keep|theirs|replace]', api: 'vaultImportFile', screen: 'vault', en: 'Import a vault export (its password is asked): keep (a value already here stays, default), theirs (the file wins) or replace.', fr: 'Importer un export de coffre (son mot de passe est demandé) : keep (une valeur déjà ici reste, par défaut), theirs (le fichier l’emporte) ou replace.' },
  { words: ['vault', 'backup'], use: '', api: 'vaultBackup', screen: 'vault', en: 'Copy the vault to .corral/out/backups/vault.', fr: 'Copier le coffre dans .corral/out/backups/vault.' },
  { words: ['vault', 'rekey'], use: '', api: 'vaultRekey', screen: 'vault', en: 'Change the passphrase.', fr: 'Changer la phrase de passe.' },
  { words: ['vault', 'lock'], use: '', api: 'vaultLock', screen: 'vault', en: 'Forget the passphrase kept for this session.', fr: 'Oublier la phrase de passe gardée pour la session.' },
  { words: ['vault', 'key-status'], use: '', api: 'vaultKeyStatus', screen: 'vault', en: 'Where the passphrase would come from (CORRAL_VAULT_KEY, ~/.corral/key, a prompt).', fr: 'D’où viendrait la phrase de passe (CORRAL_VAULT_KEY, ~/.corral/key, une saisie).' },
  { words: ['vault', 'key-set'], use: '', api: 'vaultKeySet', screen: 'vault', en: 'Write the passphrase to ~/.corral/key (read by the CLI too).', fr: 'Écrire la phrase de passe dans ~/.corral/key (lue aussi par la CLI).' },
  { words: ['vault', 'key-unset'], use: '', api: 'vaultKeyUnset', screen: 'vault', en: 'Delete ~/.corral/key.', fr: 'Supprimer ~/.corral/key.' },
  { words: ['open'], use: '<screen>', api: 'open', screen: 'home', en: 'Open a screen: home, fleet, conformity, env, vault, terminal, scripts, history, source, ci, releases, docs…', fr: 'Ouvrir un écran : home, fleet, conformity, env, vault, terminal, scripts, history, source, ci, releases, docs…' },
  { words: ['repo'], use: '<name>', api: 'selectRepo', screen: 'source', en: 'Make a repository the current one (the repository screens follow).', fr: 'Faire d’un dépôt le dépôt courant (les écrans du dépôt suivent).' },
  { words: ['script', 'list'], use: '', api: 'scriptList', screen: 'scripts', en: 'The saved scripts.', fr: 'Les scripts enregistrés.' },
  { words: ['script', 'save'], use: '<name> -- <command> ; <command> …', api: 'scriptSave', screen: 'scripts', en: 'Save a sequence of corral commands, separated by `;`.', fr: 'Enregistrer une suite de commandes corral, séparées par `;`.' },
  { words: ['script', 'run'], use: '<name>', api: 'scriptRun', screen: 'scripts', en: 'Replay a script, step by step (each step asks what it asks).', fr: 'Rejouer un script, étape par étape (chaque étape demande ce qu’elle demande).' },
  { words: ['script', 'rm'], use: '<name>', api: 'scriptRemove', screen: 'scripts', en: 'Delete a script.', fr: 'Supprimer un script.' },
  { words: ['history'], use: '', api: 'history', screen: 'history', en: 'What Corral did recently in this workspace.', fr: 'Ce que Corral a fait récemment dans cet espace de travail.' },
  { words: ['clear'], use: '', api: 'clear', screen: 'terminal', en: 'Clear the terminal.', fr: 'Effacer le terminal.' },
];

/** The longest command whose words start the line, and the arguments after it. */
function match(tokens) {
  let best = null;
  for (const c of COMMANDS) {
    if (c.words.length > tokens.length) continue;
    if (c.words.every((w, i) => tokens[i] === w) && (!best || c.words.length > best.words.length)) best = c;
  }
  return best;
}

const lang = l => (String(l || '').startsWith('fr') ? 'fr' : 'en');

function helpText(language, topic) {
  const l = lang(language);
  const rows = topic ? COMMANDS.filter(c => c.words.join(' ').startsWith(topic)) : COMMANDS;
  if (!rows.length) return [l === 'fr' ? 'Commande inconnue : ' + topic : 'Unknown command: ' + topic];
  return rows.map(c => ('corral ' + c.words.join(' ') + (c.use ? ' ' + c.use : '')).padEnd(46) + '  ' + c[l]);
}

/** The words that can follow what is typed (Tab in the terminal). */
function complete(line, names = []) {
  const tokens = line.replace(/^\s*corral\s*/, '').split(/\s+/);
  const done = tokens.slice(0, -1);
  const part = tokens[tokens.length - 1] || '';
  const previous = done[done.length - 1];
  if (previous === '--repo' || ['repos rm', 'repos on', 'repos off', 'repos up', 'repos down', 'repo'].includes(done.join(' '))) return names.filter(n => n.startsWith(part)).sort();
  if (previous === '--env') { const at = part.lastIndexOf(',') + 1; return [...environments.ids(), ...(at ? [] : ['all'])].filter(e => e.startsWith(part.slice(at))).map(e => part.slice(0, at) + e); }
  const next = new Set();
  for (const c of COMMANDS) {
    if (c.words.length <= done.length) continue;
    if (done.every((w, i) => c.words[i] === w) && c.words[done.length].startsWith(part)) next.add(c.words[done.length]);
  }
  return [...next].sort();
}

/**
 * Runs one line, or its words. `ctx`: { api: { [name]: async (args, ctx) => void }, out(text, tone), language, allow? }.
 * `allow(command, args)` may refuse it (false).
 * Returns the command found (or null). `corral` in front is optional.
 */
async function run(line, ctx) {
  let tokens = Array.isArray(line) ? [...line] : tokenize(String(line).trim());
  if (tokens[0] === 'corral') tokens = tokens.slice(1);
  if (!tokens.length) tokens = ['help'];
  const command = match(tokens);
  const l = lang(ctx.language);
  if (!command) {
    ctx.out((l === 'fr' ? 'Commande inconnue : ' : 'Unknown command: ') + tokens.join(' '), 'bad');
    const near = complete(tokens.slice(0, -1).join(' ') + ' ' + (tokens[tokens.length - 1] || '').slice(0, 2));
    if (near.length) ctx.out((l === 'fr' ? 'Vouliez-vous : ' : 'Did you mean: ') + near.join(', '), 'dim');
    ctx.out(l === 'fr' ? 'Tapez `corral help` pour la liste.' : 'Type `corral help` for the list.', 'dim');
    return null;
  }
  const args = parseArgs(tokens.slice(command.words.length), command.bool || []);
  const unknown = args.flags.env === undefined || args.flags.env === 'all' ? [] : (command.envs ? String(args.flags.env).split(',') : [args.flags.env]).map(e => (command.envs ? e.trim() : e)).filter(e => !environments.ids().includes(e));
  if (unknown.length)
    throw Error((l === 'fr' ? 'Environnement inconnu : ' : 'Unknown environment: ') + unknown.join(', ') + ' (' + environments.ids().join(', ') + (l === 'fr' ? ' ; CORRAL_ENVIRONMENTS dans corral.env)' : '; CORRAL_ENVIRONMENTS in corral.env)'));
  if (command.api === 'help') { for (const row of helpText(ctx.language, args._.join(' '))) ctx.out(row); return command; }
  const fn = ctx.api[command.api];
  if (!fn) throw Error('Not available here: corral ' + command.words.join(' '));
  if (ctx.allow && !await ctx.allow(command, args)) throw Object.assign(Error('cancelled'), { code: 'CANCELLED' });
  await fn(args, ctx);
  return command;
}

/** A script: commands separated by `;` (or lines). */
const splitScript = text => String(text).split(/;|\r?\n/).map(s => s.trim()).filter(Boolean);

module.exports = { COMMANDS, tokenize, parseArgs, match, run, helpText, complete, splitScript };
