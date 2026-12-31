'use strict';
/**
 * The keys of every Corral file, with what each one does, in English and French. One source for three things:
 *  - a new file is written with all its keys (neutral values: they change nothing until you change them) and a
 *    `$doc` object that explains each key, inside the file itself;
 *  - the Files screen finds the keys a file lacks and proposes to fill them, with the explanation beside;
 *  - the JSON Schemas of data/schemas/ (hover help and completion in the VS Code editor) are generated from it.
 * `optional` keys have no neutral value: they are explained in `$doc` (with an example) but not written.
 * Types: string, enum (options), boolean, number, list (of strings, numbers with items: 'number', or of options),
 * object (with fields: its own keys, explained one by one), map (free keys, each value described by `of`), objects (a
 * list of objects with fields). The form editor of Corral and the JSON Schemas show every key, filled or not.
 */
const F = (key, type, value, en, fr, extra = {}) => ({ key, type, value, en, fr, ...extra });
/** The value of a map entry or of a nested key without a name of its own: { type, en, fr, ... }. */
const V = (type, en, fr, extra = {}) => ({ type, en, fr, ...extra });
const LEVELS = ['read', 'write', 'admin'];
const PLACE = () => [
  F('place', 'enum', '', 'repository: one value, read by every job. environment: a value per environment, read by the deliveries only. organization: one value for several repositories, where the plan of the forge allows it (the repository otherwise). Empty: where the pipelines read it.', 'repository : une valeur, lue par tous les jobs. environment : une valeur par environnement, lues par les livraisons seulement. organization : une valeur pour plusieurs dépôts, là où le plan de la forge le permet (le dépôt sinon). Vide : là où les pipelines la lisent.', { options: ['', 'repository', 'environment', 'organization'] }),
  F('from', 'string', '', 'The environment of the vault whose value the repository gets, when they differ.', 'L’environnement du coffre dont le dépôt reçoit la valeur, quand elles diffèrent.'),
];
const KEYSPEC = (...more) => [
  F('envs', 'list', ['dev', 'staging', 'prod'], 'Environments that need it (CORRAL_ENVIRONMENTS; dev, staging, prod by default).', 'Environnements qui en ont besoin.'),
  F('secret', 'boolean', false, 'A secret (masked, published as a secret of the forge) rather than a plain variable.', 'Un secret (masqué, publié comme secret de la forge) plutôt qu’une variable.'),
  F('note', 'string', '', 'What it is and where to get it.', 'Ce que c’est et où l’obtenir.'),
  F('url', 'string', '', 'Page where the value is found.', 'Page où trouver la valeur.'),
  F('place', 'string', '', 'Where it goes on the forge: one value for the repository, one per environment, both, the organization (shared keys), or the vault only. As soon as one key says it, the template decides for all.', 'Où elle va sur la forge : une valeur pour le dépôt, une par environnement, les deux, l’organisation (clés partagées), ou le coffre seulement. Dès qu’une clé le dit, le modèle décide pour toutes.', { options: ['repository', 'environment', 'both', 'organization', 'vault'] }),
  F('from', 'string', '', 'The environment whose value the repository gets, when they differ.', 'L’environnement dont le dépôt reçoit la valeur, quand elles diffèrent.'),
  F('optional', 'boolean', false, 'Nothing to say when it has no value.', 'Rien à signaler quand elle n’a pas de valeur.'),
  ...more,
];
/** The settings of each connector, from its catalog (core/connectors.cjs): what the Connectors screen writes, no secret. */
function connectorFields() {
  const { CATALOG } = require('./connectors.cjs');
  const L = (x, l) => (x && typeof x === 'object' ? x[l] || x.en : x || '');
  return CATALOG.filter(c => c.kind !== 'forge').map(c => F(c.id, 'object', {}, L(c.about, 'en') || L(c.name, 'en'), L(c.about, 'fr') || L(c.name, 'fr'), { optional: true, fields: (c.fields || []).filter(f => !f.secret).map(f => F(f.id, f.type === 'select' ? 'enum' : 'string', f.value ?? (f.type === 'select' ? f.options[0] : ''), L(f.label, 'en'), L(f.label, 'fr'), f.type === 'select' ? { options: f.options } : {})) }));
}
const TASKS = ['install', 'lint', 'format', 'typecheck', 'test', 'build', 'audit', 'start'];

const SCHEMAS = {
  policy: {
    file: 'corral.policy.json', scope: 'starter',
    en: 'Who may do what with Corral on the whole fleet (read, write, admin).', fr: 'Qui peut faire quoi avec Corral sur toute la flotte (read, write, admin).',
    fields: [
      F('default', 'enum', 'read', 'Level of an account listed nowhere.', 'Niveau d’un compte listé nulle part.', { options: ['read', 'write', 'admin'] }),
      F('roles', 'object', { admin: [], write: [], read: [] }, 'Accounts of the forge per level. At least one admin, unless "github" is true.', 'Comptes de la forge par niveau. Au moins un admin, sauf si "github" vaut true.', { fields: [F('admin', 'list', [], 'Accounts that may do everything, including the settings of the fleet.', 'Comptes qui peuvent tout faire, y compris les réglages de la flotte.'), F('write', 'list', [], 'Accounts that may change repositories (commit, branch, release).', 'Comptes qui peuvent modifier les dépôts (commit, branche, version).'), F('read', 'list', [], 'Accounts that may only look.', 'Comptes qui peuvent seulement consulter.')] }),
      F('github', 'boolean', false, 'true: the level comes from the permission GitHub gives the account on the repository (admin, maintain → write…).', 'true : le niveau vient de la permission que GitHub donne au compte sur le dépôt (admin, maintain → write…).'),
      F('approvals', 'object', { required: 0, ttlMinutes: 60 }, 'Sensitive actions: approvals required (0 to 3) and how long one lasts, in minutes.', 'Actions sensibles : approbations requises (0 à 3) et leur durée de validité, en minutes.', { fields: [F('required', 'number', 0, 'Approvals a sensitive action needs before it runs (0 to 3).', 'Approbations qu’une action sensible exige avant de s’exécuter (0 à 3).', { min: 0, max: 3 }), F('ttlMinutes', 'number', 60, 'Minutes an approval stays valid.', 'Minutes pendant lesquelles une approbation reste valable.', { min: 1 })] }),
      F('deny', 'list', [], 'Commands nobody may run, e.g. "repos migrate".', 'Commandes que personne ne peut lancer, par exemple "repos migrate".'),
      F('require', 'object', {}, 'A command and the level it needs, e.g. { "release run": "admin" }.', 'Une commande et le niveau qu’elle exige, par exemple { "release run": "admin" }.', { type: 'map', of: V('enum', 'Level needed to run this command.', 'Niveau exigé pour lancer cette commande.', { options: LEVELS }), keyLabel: 'command' }),
      F('remote', 'enum', 'read', 'Level needed for any action that changes the forge.', 'Niveau exigé pour toute action qui modifie la forge.', { options: ['read', 'write', 'admin'] }),
      F('audit', 'object', { maxLines: 10000, maxMB: 10, keep: 5 }, 'Size of the audit log before it rotates, and how many old logs are kept.', 'Taille du journal d’audit avant rotation, et nombre d’anciens journaux gardés.', { optional: true, fields: [F('maxLines', 'number', 10000, 'Lines before the log rotates.', 'Lignes avant la rotation du journal.', { min: 100 }), F('maxMB', 'number', 10, 'Megabytes before the log rotates.', 'Mégaoctets avant la rotation du journal.', { min: 1 }), F('keep', 'number', 5, 'Old logs kept.', 'Anciens journaux gardés.', { min: 0 })] }),
    ],
  },
  work: {
    file: 'corral.work.json', scope: 'starter',
    en: 'How work is named and sorted: branch types, labels, reviewers, areas.', fr: 'Comment le travail est nommé et rangé : types de branche, étiquettes, relecteurs, zones.',
    fields: [
      F('types', 'list', ['feat', 'fix', 'chore', 'docs', 'refactor', 'test', 'ci'], 'Branch prefixes offered for new work (feat/…, fix/…).', 'Préfixes de branche proposés pour un nouveau travail (feat/…, fix/…).'),
      F('typeDescriptions', 'object', { feat: 'A new capability for the users (minor version).', fix: 'A defect corrected, behaviour as intended (patch version).' }, 'Type → when to use it, shown next to the type when committing and creating a branch (a text, or { "en": …, "fr": … }).', 'Type → quand l’utiliser, affiché à côté du type au commit et à la création d’une branche (un texte, ou { "en": …, "fr": … }).', { type: 'map', of: V('string', 'When to use this type of branch.', 'Quand utiliser ce type de branche.'), keyLabel: 'type' }),
      F('typeByLabel', 'object', { bug: 'fix', enhancement: 'feat', documentation: 'docs' }, 'Ticket label → branch type, when work starts from a ticket.', 'Étiquette de ticket → type de branche, quand un travail part d’un ticket.', { type: 'map', of: V('string', 'Type of branch for a ticket with this label.', 'Type de branche pour un ticket portant cette étiquette.'), keyLabel: 'label' }),
      F('labels', 'object', { inProgress: 'status: in progress', inReview: 'status: in review' }, 'Labels Corral puts on tickets as work moves on.', 'Étiquettes que Corral pose sur les tickets à mesure que le travail avance.', { fields: [F('inProgress', 'string', 'status: in progress', 'Label put on a ticket when a branch starts from it.', 'Étiquette posée sur un ticket quand une branche en part.'), F('inReview', 'string', 'status: in review', 'Label put on a ticket when its pull request opens.', 'Étiquette posée sur un ticket quand sa pull request s’ouvre.')] }),
      F('reviewers', 'list', [], 'Accounts asked to review every pull request.', 'Comptes sollicités pour relire chaque pull request.'),
      F('teamReviewers', 'list', [], 'Teams asked to review every pull request.', 'Équipes sollicitées pour relire chaque pull request.'),
      F('requireIssue', 'boolean', false, 'true: every branch must start from a ticket.', 'true : chaque branche doit partir d’un ticket.'),
      F('autoLabel', 'boolean', true, 'Label pull requests by the areas they touch.', 'Étiqueter les pull requests selon les zones qu’elles touchent.'),
      F('areas', 'object', { 'area: docs': ['docs/', 'documentation/', '*.md'], 'area: ci': ['.github/', 'ci/'] }, 'Area label → paths; a pull request touching one of them gets the label.', 'Étiquette de zone → chemins ; une pull request qui en touche un reçoit l’étiquette.', { type: 'map', of: V('list', 'Paths or globs of this area.', 'Chemins ou motifs de cette zone.'), keyLabel: 'label' }),
      F('sizes', 'list', [10, 100, 500], 'Thresholds in changed lines for the size labels (increasing numbers).', 'Seuils en lignes modifiées des étiquettes de taille (nombres croissants).', { optional: true, items: 'number' }),
    ],
  },
  licenses: {
    file: 'corral.licenses.json', scope: 'starter',
    en: 'Which dependency licenses are refused, to review, or yours.', fr: 'Licences des dépendances refusées, à revoir, ou les vôtres.',
    fields: [
      F('deny', 'list', ['AGPL-*', 'SSPL-*', 'BUSL-*'], 'Refused: the check fails. SPDX identifiers, * allowed.', 'Refusées : la vérification échoue. Identifiants SPDX, * permis.'),
      F('review', 'list', ['GPL-*', 'LGPL-*', 'MPL-*', 'UNLICENSED', 'UNKNOWN'], 'To review by a person before release.', 'À revoir par une personne avant publication.'),
      F('own', 'list', [], 'Your own packages, whatever their license (the scope, e.g. "@acme/*").', 'Vos propres paquets, quelle que soit leur licence (le scope, par exemple "@acme/*").'),
    ],
  },
  ecosystems: {
    file: 'corral.ecosystems.json', scope: 'starter', map: true,
    en: 'Languages Corral does not know, declared as data: one entry per language.', fr: 'Langages que Corral ne connaît pas, déclarés en données : une entrée par langage.',
    example: { zig: { label: 'Zig', markers: ['build.zig'], commands: { build: 'zig build', test: 'zig build test' }, setup: [], purl: 'generic', deliverable: 'binary' } },
    fields: [
      F('label', 'string', '', 'Name shown.', 'Nom affiché.'),
      F('markers', 'list', [], 'Files that reveal the language at the root (globs allowed).', 'Fichiers qui révèlent le langage à la racine (motifs permis).'),
      F('commands', 'object', {}, 'Task → command: install, lint, format, test, build, audit…', 'Tâche → commande : install, lint, format, test, build, audit…', { type: 'map', of: V('string', 'Command of this task.', 'Commande de cette tâche.'), keys: TASKS, keyLabel: 'task' }),
      F('setup', 'list', [], 'Commands of the pipeline that install the toolchain.', 'Commandes du pipeline qui installent la chaîne d’outils.'),
      F('purl', 'string', 'generic', 'Package type in the inventory (purl).', 'Type de paquet dans l’inventaire (purl).'),
      F('deliverable', 'enum', 'binary', 'What a release delivers.', 'Ce que livre une version.', { options: ['binary', 'package', 'image', 'site', 'none'] }),
    ],
  },
  ai: {
    file: 'corral.ai.json', scope: 'starter',
    en: 'Models of the assistant, per provider, and the one used.', fr: 'Modèles de l’assistant, par fournisseur, et celui utilisé.',
    fields: [
      F('models', 'object', { anthropic: ['claude-sonnet-5-5'] }, 'Provider → models offered (anthropic, openai, gemini, mistral…).', 'Fournisseur → modèles proposés (anthropic, openai, gemini, mistral…).', { type: 'map', of: V('list', 'Models offered by this provider.', 'Modèles proposés par ce fournisseur.'), keys: ['anthropic', 'openai', 'gemini', 'mistral'], keyLabel: 'provider' }),
      F('selected', 'object', { anthropic: 'claude-sonnet-5-5' }, 'Provider → model used, taken from its list.', 'Fournisseur → modèle utilisé, pris dans sa liste.', { type: 'map', of: V('string', 'Model used for this provider, taken from its list.', 'Modèle utilisé pour ce fournisseur, pris dans sa liste.'), keys: ['anthropic', 'openai', 'gemini', 'mistral'], keyLabel: 'provider' }),
    ],
  },
  product: {
    file: 'corral.product.json', scope: 'repo',
    en: 'The product sheet of this repository: read by documents, releases and tasks.', fr: 'La fiche produit de ce dépôt : lue par les documents, les versions et les tâches.',
    fields: [
      F('name', 'string', '', 'Name of the product.', 'Nom du produit.'),
      F('description', 'string', '', 'One sentence on what it is.', 'Une phrase sur ce que c’est.'),
      F('version', 'string', '0.1.0', 'Only for a project with no manifest and no release tag yet (generic): its starting version. Otherwise the version comes from package.json, pyproject.toml or Cargo.toml, or from the release tag: never copy it here.', 'Seulement pour un projet sans manifeste ni tag de version (generic) : sa version de départ. Sinon la version vient de package.json, pyproject.toml ou Cargo.toml, ou du tag de version : ne la recopiez jamais ici.', { optional: true }),
      F('type', 'string', '', 'Kind of product: application, library, service, site…', 'Type de produit : application, bibliothèque, service, site…'),
      F('stack', 'list', [], 'Technologies used.', 'Technologies utilisées.'),
      F('owners', 'list', [], 'People responsible (the first is the owner of new documents).', 'Responsables (le premier est propriétaire des nouveaux documents).'),
      F('commands', 'object', { test: 'make check' }, 'Task → command, winning over detection.', 'Tâche → commande, prioritaire sur la détection.', { optional: true, type: 'map', of: V('string', 'Command of this task.', 'Commande de cette tâche.'), keys: TASKS, keyLabel: 'task' }),
    ],
  },
  release: {
    file: 'corral.release.json', scope: 'repo',
    en: 'How this repository is released.', fr: 'Comment ce dépôt est publié.',
    fields: [
      F('kind', 'enum', 'generic', 'Kind of project: node, python, rust, go, docker or generic (scripts).', 'Type de projet : node, python, rust, go, docker ou generic (scripts).', { options: ['node', 'python', 'rust', 'go', 'docker', 'generic'] }),
      F('tagPrefix', 'string', '', 'Series of the release tags: "v", "app@", "@org/app@"; empty: detected from the tags.', 'Série des tags de version : "v", "app@", "@org/app@" ; vide : déduite des tags.'),
      F('registry', 'enum', 'npm', 'For kind generic: registry where the release is published (Corral checks it is there).', 'Pour kind generic : registre où la version est publiée (Corral vérifie qu’elle y est).', { optional: true, options: ['npm', 'pypi', 'crates', 'goproxy', 'rubygems', 'nuget', 'packagist', 'maven'] }),
      F('name', 'string', 'my-package', 'For a declared registry: the package name there.', 'Pour un registre déclaré : le nom du paquet dans ce registre.', { optional: true }),
      F('versionFiles', 'objects', [{ path: 'docs/install.md', type: 'generic' }], 'Other files the new version job writes the version into, beside the manifests it finds by itself.', 'Autres fichiers où la tâche nouvelle version écrit la version, en plus des manifestes qu’elle trouve seule.', { optional: true, fields: [
        F('path', 'string', '', 'Path of the file, from the root of the repository.', 'Chemin du fichier, depuis la racine du dépôt.', { required: true }),
        F('type', 'enum', 'generic', 'How the version is found: generic (lines marked x-release-please-version), json, yaml, toml (with jsonpath), xml (with xpath).', 'Comment la version est trouvée : generic (lignes marquées x-release-please-version), json, yaml, toml (avec jsonpath), xml (avec xpath).', { options: ['generic', 'json', 'yaml', 'toml', 'xml'], required: true }),
        F('jsonpath', 'string', '$.version', 'For json, yaml and toml: where the version is.', 'Pour json, yaml et toml : où est la version.', { optional: true }),
        F('xpath', 'string', '//project/version', 'For xml: where the version is.', 'Pour xml : où est la version.', { optional: true }),
      ] }),
    ],
  },
  plugins: {
    file: 'corral.plugins.json', scope: 'starter',
    en: 'The plugins of the fleet: which are on, at which version, from where, with which permissions (written by Corral when a plugin is installed or allowed).', fr: 'Les plugins de la flotte : lesquels sont actifs, en quelle version, d’où, avec quelles permissions (écrit par Corral quand un plugin est installé ou autorisé).',
    fields: [
      F('plugins', 'object', {}, 'Plugin id → its state.', 'Identifiant de plugin → son état.', { type: 'map', keyLabel: 'plugin', of: V('object', 'State of this plugin.', 'État de ce plugin.', { fields: [
        F('enabled', 'boolean', true, 'The plugin runs (false: installed, kept off).', 'Le plugin tourne (false : installé, laissé éteint).'),
        F('version', 'string', '', 'Version allowed; another version asks again.', 'Version autorisée ; une autre version redemande.'),
        F('origin', 'string', '', 'Where it was installed from (the catalog, a folder, a repository).', 'D’où il a été installé (le catalogue, un dossier, un dépôt).'),
        F('integrity', 'string', '', 'Fingerprint of its files when it was allowed: a change asks again.', 'Empreinte de ses fichiers quand il a été autorisé : un changement redemande.'),
        F('permissions', 'list', [], 'Permissions granted.', 'Permissions accordées.', { options: ['process', 'network', 'files', 'corral', 'connectors', 'vault', 'forge', 'secrets', 'accounts', 'organization', 'terminals'] }),
      ] }) }),
    ],
  },
  'vault-places': {
    file: 'corral.vault-places.json', scope: 'starter',
    en: 'Where the keys of the vault go on the forge, when you chose it (Vault and forge, or Publish): names only, no value. A key that is not here goes where the pipelines read it.', fr: 'Où vont les clés du coffre sur la forge, quand vous l’avez choisi (Coffre et forge, ou Publier) : des noms seulement, aucune valeur. Une clé absente d’ici va là où les pipelines la lisent.',
    fields: [
      F('shared', 'object', {}, 'The keys whose place is chosen for every repository.', 'Les clés dont la place est choisie pour tous les dépôts.', { type: 'map', keyLabel: 'key', of: V('object', 'The choice for a key.', 'Le choix pour une clé.', { fields: PLACE() }) }),
      F('repos', 'object', {}, 'Repository → the keys whose place is chosen.', 'Dépôt → les clés dont la place est choisie.', { type: 'map', keyLabel: 'repository', of: V('map', 'The keys of this repository.', 'Les clés de ce dépôt.', { keyLabel: 'key', of: V('object', 'The choice for a key.', 'Le choix pour une clé.', { fields: PLACE() }) }) }),
    ],
  },
  'vault-template': {
    file: 'corral.vault-template.json', scope: 'starter',
    en: 'The keys each repository needs, per environment, without any value (Vault and forge plugin); the values are typed in the Vault screen.', fr: 'Les clés dont chaque dépôt a besoin, par environnement, sans aucune valeur (plugin Coffre et forge) ; les valeurs se saisissent dans l’écran Coffre.',
    fields: [
      F('shared', 'object', {}, 'Keys with one value for the whole organization.', 'Clés à valeur unique pour toute l’organisation.', { type: 'map', keyLabel: 'key', of: V('object', 'A key of the vault.', 'Une clé du coffre.', { fields: KEYSPEC(
        F('repos', 'list', [], 'The repositories that receive it (none listed: all of them).', 'Les dépôts qui la reçoivent (aucun : tous).'),
        F('dependabot', 'list', [], 'The repositories where Dependabot gets it too.', 'Les dépôts où Dependabot la reçoit aussi.')) }) }),
      F('keep', 'object', {}, 'The exceptions: names (NODE_VERSION, *_VERSION) set on the forge itself, never sent nor deleted, and why.', 'Les exceptions : des noms (NODE_VERSION, *_VERSION) posés sur la forge, jamais envoyés ni supprimés, et pourquoi.', { type: 'map', keyLabel: 'name', of: V('string', 'Why.', 'Pourquoi.') }),
      F('repos', 'object', {}, 'Repository → its own keys.', 'Dépôt → ses propres clés.', { type: 'map', keyLabel: 'repository', of: V('map', 'The keys of this repository.', 'Les clés de ce dépôt.', { keyLabel: 'key', of: V('object', 'A key of the vault.', 'Une clé du coffre.', { fields: KEYSPEC(F('dependabot', 'boolean', false, 'Dependabot gets it too.', 'Dependabot la reçoit aussi.')) }) }) }),
    ],
  },
  plugin: {
    file: 'corral-plugin.json', scope: 'plugin',
    en: 'The manifest of a Corral plugin: who it is, what it may use, its commands and where they appear.', fr: 'Le manifeste d’un plugin Corral : qui il est, ce qu’il peut utiliser, ses commandes et où elles apparaissent.',
    fields: [
      F('id', 'string', '', 'Lowercase letters, digits and dashes (2 to 40): the name of its folder.', 'Minuscules, chiffres et tirets (2 à 40) : le nom de son dossier.', { required: true, pattern: '^[a-z][a-z0-9-]{1,39}$' }),
      F('name', 'string', '', 'Name shown.', 'Nom affiché.', { required: true }),
      F('version', 'string', '1.0.0', 'SemVer version.', 'Version SemVer.', { required: true, pattern: '^\\d+\\.\\d+\\.\\d+(-[\\w.]+)?$' }),
      F('description', 'string', '', 'What it does, in a few sentences.', 'Ce qu’il fait, en quelques phrases.'),
      F('author', 'string', '', 'Who maintains it.', 'Qui le maintient.'),
      F('main', 'string', 'index.cjs', 'Its code: a .cjs or .js file of the plugin.', 'Son code : un fichier .cjs ou .js du plugin.', { required: true, pattern: '^[\\w./-]+\\.c?js$' }),
      F('engines', 'object', { corral: '>=3.0.0' }, 'Versions of Corral it runs on.', 'Versions de Corral sur lesquelles il tourne.', { fields: [F('corral', 'string', '>=3.0.0', 'Range: >=3.0.0, ^3.1.0, 3.x.', 'Plage : >=3.0.0, ^3.1.0, 3.x.')] }),
      F('permissions', 'list', [], 'What it may use; Corral asks before granting.', 'Ce qu’il peut utiliser ; Corral demande avant d’accorder.', { options: ['process', 'network', 'files', 'corral', 'connectors', 'vault', 'forge', 'secrets', 'accounts', 'organization', 'terminals'] }),
      F('contributes', 'object', { commands: [] }, 'Its commands and where they appear.', 'Ses commandes et où elles apparaissent.', { required: true, fields: [
        F('commands', 'objects', [], 'The commands of the plugin (at least one).', 'Les commandes du plugin (au moins une).', { fields: [
          F('id', 'string', '', 'Function exported by main.', 'Fonction exportée par main.', { required: true, pattern: '^[a-z][a-z0-9-]{0,39}$' }),
          F('title', 'string', '', 'Name shown.', 'Nom affiché.', { required: true }),
          F('description', 'string', '', 'What it does.', 'Ce qu’elle fait.'),
          F('hidden', 'boolean', false, 'Called by its views only, not listed.', 'Appelée par ses vues seulement, pas listée.'),
          F('args', 'objects', [], 'Fields asked before it runs (none: it runs at once).', 'Champs demandés avant qu’elle tourne (aucun : elle tourne tout de suite).', { fields: [
            F('id', 'string', '', 'Name of the argument.', 'Nom de l’argument.', { required: true }),
            F('label', 'string', '', 'Label of the field.', 'Libellé du champ.'),
            F('type', 'enum', 'text', 'Kind of field.', 'Type de champ.', { options: ['text', 'number', 'select', 'boolean', 'password', 'repo'] }),
            F('value', 'string', '', 'Value proposed.', 'Valeur proposée.'),
            F('placeholder', 'string', '', 'Hint shown in the empty field.', 'Indication dans le champ vide.'),
          ] }),
        ] }),
        F('actions', 'objects', [], 'Buttons in the screens of Corral, each running a command.', 'Boutons dans les écrans de Corral, chacun lançant une commande.', { fields: [
          F('id', 'string', '', 'Name of the button.', 'Nom du bouton.', { required: true }),
          F('slot', 'enum', 'home', 'Where it appears.', 'Où il apparaît.', { required: true, options: ['vault.publish', 'fleet', 'repo.tools', 'repo.ci', 'repo.runners', 'branches.commit', 'branches.ref', 'branches.drop', 'docs', 'releases', 'security', 'home'] }),
          F('command', 'string', '', 'Command it runs (declared in commands).', 'Commande lancée (déclarée dans commands).', { required: true }),
          F('title', 'string', '', 'Label of the button.', 'Libellé du bouton.'),
        ] }),
      ] }),
      F('l10n', 'object', {}, 'Language → the translated texts.', 'Langue → les textes traduits.', { type: 'map', keys: ['fr'], keyLabel: 'language', of: V('object', 'Texts in this language.', 'Textes dans cette langue.', { fields: [
        F('name', 'string', '', 'Name.', 'Nom.'),
        F('description', 'string', '', 'Description.', 'Description.'),
        F('commands', 'object', {}, 'Command id → its title and description.', 'Identifiant de commande → son titre et sa description.', { type: 'map', keyLabel: 'command', of: V('object', 'Texts of this command.', 'Textes de cette commande.', { fields: [F('title', 'string', '', 'Title.', 'Titre.'), F('description', 'string', '', 'Description.', 'Description.')] }) }),
        F('actions', 'object', {}, 'Action id → its label.', 'Identifiant d’action → son libellé.', { type: 'map', keyLabel: 'action', of: V('string', 'Label.', 'Libellé.') }),
      ] }) }),
    ],
  },
  connectors: {
    file: 'corral.connectors.json', scope: 'starter',
    en: 'Where Corral sends documents, reports, messages and its history (Connectors screen). No secret here: passwords and tokens stay in VS Code.', fr: 'Où Corral envoie documents, rapports, messages et son historique (écran Connecteurs). Aucun secret ici : mots de passe et jetons restent dans VS Code.',
    fields: [F('connectors', 'object', {}, 'Connector → its settings (written by the Connectors screen).', 'Connecteur → ses réglages (écrits par l’écran Connecteurs).', { fields: connectorFields() })],
  },
  organization: {
    file: 'product.organization.json', scope: 'starter',
    en: 'The organization: name and description used in documents and sites.', fr: 'L’organisation : nom et description repris dans les documents et les sites.',
    fields: [
      F('name', 'string', '', 'Name of the organization.', 'Nom de l’organisation.'),
      F('description', 'string', '', 'One sentence on what it does.', 'Une phrase sur ce qu’elle fait.'),
      F('website', 'string', '', 'Address of its website.', 'Adresse de son site.'),
    ],
  },
  legal: {
    file: 'legal/profile.json', scope: 'starter',
    en: 'The legal entity: licenses, privacy and legal pages.', fr: 'L’entité juridique : licences, confidentialité et pages légales.',
    fields: [
      F('entity', 'string', '', 'Legal name, holder of the copyright.', 'Raison sociale, titulaire des droits.'),
      F('contact', 'string', '', 'Contact for privacy requests.', 'Contact pour les demandes liées aux données personnelles.'),
      F('country', 'string', '', 'Country of the entity (ISO code, e.g. FR).', 'Pays de l’entité (code ISO, par exemple FR).'),
      F('regions', 'list', [], 'Where users are: eu, us, uk…', 'Où sont les utilisateurs : eu, us, uk…'),
      F('dataCategories', 'list', [], 'Personal data handled: account, usage, payment, location…', 'Données personnelles traitées : account, usage, payment, location…'),
      F('minors', 'boolean', false, 'The product may be used by minors.', 'Le produit peut être utilisé par des mineurs.'),
      F('payments', 'boolean', false, 'The product takes payments.', 'Le produit encaisse des paiements.'),
      F('ai', 'boolean', false, 'The product uses AI on user data.', 'Le produit utilise de l’IA sur les données des utilisateurs.'),
    ],
  },
};

const isMeta = key => String(key).startsWith('$');
const clone = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const docOf = (s, f, lang) => (lang === 'fr' ? f.fr : f.en) + (f.optional ? (lang === 'fr' ? ' Facultatif, exemple : ' : ' Optional, example: ') + JSON.stringify(f.value) : '');

/** `$doc` of a file: a line on the file, then one per key. */
function docBlock(kind, lang = 'en') {
  const s = SCHEMAS[kind];
  const doc = { '': (lang === 'fr' ? s.fr : s.en) + (lang === 'fr' ? ' Ce bloc $doc n’est lu par aucun outil : supprimez-le si vous voulez.' : ' This $doc block is read by no tool: remove it if you like.') };
  if (s.map) {
    doc[''] += lang === 'fr' ? ' Chaque entrée : ' : ' Each entry: ';
    for (const f of s.fields) doc['<id>.' + f.key] = docOf(s, f, lang);
  } else for (const f of s.fields) doc[f.key] = docOf(s, f, lang);
  return doc;
}

/** A new file with every key (neutral values) and its `$doc`. */
function template(kind, lang = 'en') {
  const s = SCHEMAS[kind];
  if (!s) throw Error('Unknown Corral file: ' + kind);
  const out = { $doc: docBlock(kind, lang) };
  if (s.map) Object.assign(out, clone(s.example));
  else for (const f of s.fields) if (!f.optional) out[f.key] = clone(f.value);
  return out;
}

/** The keys a file lacks: [{ key, type, value (proposed), doc, optional, options, entry? }] (entry: id in a map file). */
function missingKeys(kind, data, lang = 'en') {
  const s = SCHEMAS[kind];
  if (!s || !data || typeof data !== 'object' || Array.isArray(data)) return [];
  const row = (f, entry) => ({ key: f.key, type: ['map', 'objects'].includes(f.type) ? 'object' : f.type, value: clone(f.value), doc: lang === 'fr' ? f.fr : f.en, optional: !!f.optional, options: f.options || null, ...(entry ? { entry } : {}) });
  if (s.map) {
    const out = [];
    for (const [id, entry] of Object.entries(data)) if (!isMeta(id) && entry && typeof entry === 'object') for (const f of s.fields) if (!Object.hasOwn(entry, f.key)) out.push(row(f, id));
    return out;
  }
  return s.fields.filter(f => !Object.hasOwn(data, f.key)).map(f => row(f));
}

/** Checks one value against its key: '' or the problem. */
function checkValue(f, value) {
  if (f.type === 'string') return typeof value === 'string' ? '' : 'text expected';
  if (f.type === 'enum') return f.options.includes(value) ? '' : 'one of ' + f.options.join(', ');
  if (f.type === 'boolean') return typeof value === 'boolean' ? '' : 'true or false';
  if (f.type === 'number') return Number.isFinite(value) ? '' : 'a number';
  if (f.type === 'list') return Array.isArray(value) && value.every(x => (f.items === 'number' ? Number.isFinite(x) : typeof x === 'string')) && (!f.options || value.every(x => f.options.includes(x))) ? '' : f.options ? 'a list of ' + f.options.join(', ') : 'a list';
  if (f.type === 'object' || f.type === 'map') return value && typeof value === 'object' && !Array.isArray(value) ? '' : 'a JSON object';
  if (f.type === 'objects') return Array.isArray(value) && value.every(x => x && typeof x === 'object' && !Array.isArray(x)) ? '' : 'a list of objects';
  return '';
}

/**
 * The text of the file with `values` added ({ key: value } or { "entry.key": value } for a map file), the `$doc`
 * completed for them. Existing keys are never changed; the order of the file is kept, new keys come last.
 */
function fill(kind, text, values, lang = 'en') {
  const s = SCHEMAS[kind];
  if (!s) throw Error('Unknown Corral file: ' + kind);
  const data = text && text.trim() ? JSON.parse(text) : {};
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('The file is not a JSON object.');
  const added = [];
  for (const [name, value] of Object.entries(values || {})) {
    const [entry, key] = s.map ? name.split(/\.(?=[^.]+$)/) : [null, name];
    const f = s.fields.find(x => x.key === key);
    if (!f) throw Error('Unknown key: ' + name);
    const problem = checkValue(f, value);
    if (problem) throw Error(name + ': ' + problem);
    const target = s.map ? (data[entry] && typeof data[entry] === 'object' ? data[entry] : null) : data;
    if (!target || Object.hasOwn(target, key)) continue;
    target[key] = value;
    added.push(name);
  }
  if (added.length) {
    const full = docBlock(kind, lang);
    const doc = data.$doc && typeof data.$doc === 'object' ? data.$doc : null;
    if (doc) for (const name of added) { const k = s.map ? '<id>.' + name.split('.').pop() : name; if (!Object.hasOwn(doc, k) && full[k]) doc[k] = full[k]; }
  }
  return { text: JSON.stringify(data, null, 2) + '\n', added };
}

/** The JSON Schema of one key or value (recursive): description, default, type, and the contract of what it holds. */
function propOf(f, lang = 'en') {
  const base = { description: (lang === 'fr' ? f.fr : f.en) || undefined, ...(f.value !== undefined ? { default: f.value } : {}) };
  const t = f.type;
  if (t === 'enum') return { ...base, enum: f.options };
  if (t === 'list') return { ...base, type: 'array', items: f.options ? { enum: f.options } : { type: f.items === 'number' ? 'number' : 'string' } };
  if (t === 'objects') return { ...base, type: 'array', items: objectOf(f.fields || [], lang) };
  if (t === 'map') return { ...base, type: 'object', ...(f.keyLabel ? { 'x-key': f.keyLabel } : {}), ...(f.keys ? { 'x-keys': f.keys } : {}), additionalProperties: f.of ? propOf(f.of, lang) : true };
  if (t === 'object') return f.fields ? { ...base, ...objectOf(f.fields, lang) } : { ...base, type: 'object' };
  if (t === 'number') return { ...base, type: 'number', ...(f.min !== undefined ? { minimum: f.min } : {}), ...(f.max !== undefined ? { maximum: f.max } : {}) };
  if (t === 'string') return { ...base, type: 'string', ...(f.pattern ? { pattern: f.pattern } : {}) };
  return { ...base, type: t };
}
function objectOf(fields, lang) {
  const required = fields.filter(f => f.required).map(f => f.key);
  return { type: 'object', properties: Object.fromEntries(fields.map(f => [f.key, propOf(f, lang)])), ...(required.length ? { required } : {}) };
}

/** JSON Schema of a file, for the VS Code editor (hover help, completion, missing keys) and the form editor of Corral. */
function jsonSchema(kind, lang = 'en') {
  const s = SCHEMAS[kind];
  const meta = { $doc: { type: 'object', description: lang === 'fr' ? 'Explications des clés (lues par aucun outil).' : 'Explanations of the keys (read by no tool).' }, $schema: { type: 'string' } };
  const head = { $schema: 'http://json-schema.org/draft-07/schema#', title: s.file, description: lang === 'fr' ? s.fr : s.en, type: 'object' };
  if (s.map) return { ...head, properties: meta, additionalProperties: objectOf(s.fields, lang) };
  const body = objectOf(s.fields, lang);
  return { ...head, properties: { ...meta, ...body.properties }, ...(body.required ? { required: body.required } : {}) };
}

const kindOfFile = file => Object.keys(SCHEMAS).find(k => SCHEMAS[k].file === file || 'corral.' + k + '.json' === file) || null;

module.exports = { SCHEMAS, template, missingKeys, fill, jsonSchema, docBlock, kindOfFile, isMeta, checkValue };
