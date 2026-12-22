'use strict';
/**
 * The keys of every Corral file, with what each one does, in English and French. One source for three things:
 *  - a new file is written with all its keys (neutral values: they change nothing until you change them) and a
 *    `$doc` object that explains each key, inside the file itself;
 *  - the Files screen finds the keys a file lacks and proposes to fill them, with the explanation beside;
 *  - the JSON Schemas of data/schemas/ (hover help and completion in the VS Code editor) are generated from it.
 * `optional` keys have no neutral value: they are explained in `$doc` (with an example) but not written.
 * Types: string, enum (options), boolean, number, list (of strings), object (edited as JSON).
 */
const F = (key, type, value, en, fr, extra = {}) => ({ key, type, value, en, fr, ...extra });

const SCHEMAS = {
  policy: {
    file: 'corral.policy.json', scope: 'starter',
    en: 'Who may do what with Corral on the whole fleet (read, write, admin).', fr: 'Qui peut faire quoi avec Corral sur toute la flotte (read, write, admin).',
    fields: [
      F('default', 'enum', 'read', 'Level of an account listed nowhere.', 'Niveau d’un compte listé nulle part.', { options: ['read', 'write', 'admin'] }),
      F('roles', 'object', { admin: [], write: [], read: [] }, 'Accounts of the forge per level. At least one admin, unless "github" is true.', 'Comptes de la forge par niveau. Au moins un admin, sauf si "github" vaut true.'),
      F('github', 'boolean', false, 'true: the level comes from the permission GitHub gives the account on the repository (admin, maintain → write…).', 'true : le niveau vient de la permission que GitHub donne au compte sur le dépôt (admin, maintain → write…).'),
      F('approvals', 'object', { required: 0, ttlMinutes: 60 }, 'Sensitive actions: approvals required (0 to 3) and how long one lasts, in minutes.', 'Actions sensibles : approbations requises (0 à 3) et leur durée de validité, en minutes.'),
      F('deny', 'list', [], 'Commands nobody may run, e.g. "repos migrate".', 'Commandes que personne ne peut lancer, par exemple "repos migrate".'),
      F('require', 'object', {}, 'A command and the level it needs, e.g. { "release run": "admin" }.', 'Une commande et le niveau qu’elle exige, par exemple { "release run": "admin" }.'),
      F('remote', 'enum', 'read', 'Level needed for any action that changes the forge.', 'Niveau exigé pour toute action qui modifie la forge.', { options: ['read', 'write', 'admin'] }),
      F('audit', 'object', { maxLines: 10000, maxMB: 10, keep: 5 }, 'Size of the audit log before it rotates, and how many old logs are kept.', 'Taille du journal d’audit avant rotation, et nombre d’anciens journaux gardés.', { optional: true }),
    ],
  },
  work: {
    file: 'corral.work.json', scope: 'starter',
    en: 'How work is named and sorted: branch types, labels, reviewers, areas.', fr: 'Comment le travail est nommé et rangé : types de branche, étiquettes, relecteurs, zones.',
    fields: [
      F('types', 'list', ['feat', 'fix', 'chore', 'docs', 'refactor', 'test', 'ci'], 'Branch prefixes offered for new work (feat/…, fix/…).', 'Préfixes de branche proposés pour un nouveau travail (feat/…, fix/…).'),
      F('typeDescriptions', 'object', { feat: 'A new capability for the users (minor version).', fix: 'A defect corrected, behaviour as intended (patch version).' }, 'Type → when to use it, shown next to the type when committing and creating a branch (a text, or { "en": …, "fr": … }).', 'Type → quand l’utiliser, affiché à côté du type au commit et à la création d’une branche (un texte, ou { "en": …, "fr": … }).'),
      F('typeByLabel', 'object', { bug: 'fix', enhancement: 'feat', documentation: 'docs' }, 'Ticket label → branch type, when work starts from a ticket.', 'Étiquette de ticket → type de branche, quand un travail part d’un ticket.'),
      F('labels', 'object', { inProgress: 'status: in progress', inReview: 'status: in review' }, 'Labels Corral puts on tickets as work moves on.', 'Étiquettes que Corral pose sur les tickets à mesure que le travail avance.'),
      F('reviewers', 'list', [], 'Accounts asked to review every pull request.', 'Comptes sollicités pour relire chaque pull request.'),
      F('teamReviewers', 'list', [], 'Teams asked to review every pull request.', 'Équipes sollicitées pour relire chaque pull request.'),
      F('requireIssue', 'boolean', false, 'true: every branch must start from a ticket.', 'true : chaque branche doit partir d’un ticket.'),
      F('autoLabel', 'boolean', true, 'Label pull requests by the areas they touch.', 'Étiqueter les pull requests selon les zones qu’elles touchent.'),
      F('areas', 'object', { 'area: docs': ['docs/', 'documentation/', '*.md'], 'area: ci': ['.github/', 'ci/'] }, 'Area label → paths; a pull request touching one of them gets the label.', 'Étiquette de zone → chemins ; une pull request qui en touche un reçoit l’étiquette.'),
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
      F('commands', 'object', {}, 'Task → command: install, lint, format, test, build, audit…', 'Tâche → commande : install, lint, format, test, build, audit…'),
      F('setup', 'list', [], 'Commands of the pipeline that install the toolchain.', 'Commandes du pipeline qui installent la chaîne d’outils.'),
      F('purl', 'string', 'generic', 'Package type in the inventory (purl).', 'Type de paquet dans l’inventaire (purl).'),
      F('deliverable', 'enum', 'binary', 'What a release delivers.', 'Ce que livre une version.', { options: ['binary', 'package', 'image', 'site', 'none'] }),
    ],
  },
  ai: {
    file: 'corral.ai.json', scope: 'starter',
    en: 'Models of the assistant, per provider, and the one used.', fr: 'Modèles de l’assistant, par fournisseur, et celui utilisé.',
    fields: [
      F('models', 'object', { anthropic: ['claude-sonnet-5-5'] }, 'Provider → models offered (anthropic, openai, gemini, mistral…).', 'Fournisseur → modèles proposés (anthropic, openai, gemini, mistral…).'),
      F('selected', 'object', { anthropic: 'claude-sonnet-5-5' }, 'Provider → model used, taken from its list.', 'Fournisseur → modèle utilisé, pris dans sa liste.'),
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
      F('commands', 'object', { test: 'make check' }, 'Task → command, winning over detection.', 'Tâche → commande, prioritaire sur la détection.', { optional: true }),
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
    ],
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
  const row = (f, entry) => ({ key: f.key, type: f.type, value: clone(f.value), doc: lang === 'fr' ? f.fr : f.en, optional: !!f.optional, options: f.options || null, ...(entry ? { entry } : {}) });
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
  if (f.type === 'list') return Array.isArray(value) && value.every(x => (f.items === 'number' ? Number.isFinite(x) : typeof x === 'string')) ? '' : 'a list';
  if (f.type === 'object') return value && typeof value === 'object' && !Array.isArray(value) ? '' : 'a JSON object';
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

/** JSON Schema of a file, for the VS Code editor (hover help, completion, missing keys). */
function jsonSchema(kind, lang = 'en') {
  const s = SCHEMAS[kind];
  const prop = f => {
    const base = { description: lang === 'fr' ? f.fr : f.en, default: f.value };
    if (f.type === 'enum') return { ...base, enum: f.options };
    if (f.type === 'list') return { ...base, type: 'array', items: { type: f.items === 'number' ? 'number' : 'string' } };
    if (f.type === 'object') return { ...base, type: 'object' };
    return { ...base, type: f.type };
  };
  const props = Object.fromEntries(s.fields.map(f => [f.key, prop(f)]));
  const meta = { $doc: { type: 'object', description: 'Explanations of the keys (read by no tool).' }, $schema: { type: 'string' } };
  if (s.map) return { $schema: 'http://json-schema.org/draft-07/schema#', title: s.file, description: lang === 'fr' ? s.fr : s.en, type: 'object', properties: meta, additionalProperties: { type: 'object', properties: props, required: ['markers', 'commands'] } };
  return { $schema: 'http://json-schema.org/draft-07/schema#', title: s.file, description: lang === 'fr' ? s.fr : s.en, type: 'object', properties: { ...meta, ...props } };
}

const kindOfFile = file => Object.keys(SCHEMAS).find(k => SCHEMAS[k].file === file || 'corral.' + k + '.json' === file) || null;

module.exports = { SCHEMAS, template, missingKeys, fill, jsonSchema, docBlock, kindOfFile, isMeta, checkValue };
