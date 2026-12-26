'use strict';
/**
 * A workspace from nothing: no starter folder on this computer, none on a forge.
 *
 *   inspect   what the chosen folder already holds (a starter, a git repository, clones and where they come from)
 *   files     what a new starter folder contains, as text
 *   create    writes it: an existing file is completed (.gitignore) or left as it is, never replaced
 *
 * The questions and the forge are in host.cjs (newWorkspace, starterPublish); nothing here opens a window or a network.
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const starter = require('./starter.cjs');
const { parseRemote } = require('./fleetforge.cjs');

/** The forges offered. `host` empty: asked. `forge`: written in corral.env only when the host does not say it. */
const FORGES = [
  { id: 'github', label: 'GitHub', host: 'github.com' },
  { id: 'gitlab', label: 'GitLab', host: 'gitlab.com' },
  { id: 'codeberg', label: 'Codeberg', host: 'codeberg.org' },
  { id: 'github-enterprise', label: 'GitHub Enterprise', host: '', forge: 'github' },
  { id: 'gitlab-self', label: 'GitLab self-managed', host: '', forge: 'gitlab' },
  { id: 'gitea', label: 'Gitea', host: '', forge: 'gitea' },
  { id: 'forgejo', label: 'Forgejo', host: '', forge: 'forgejo' },
];
const KNOWN_HOSTS = new Set(FORGES.map(f => f.host).filter(Boolean).concat('gitea.com'));
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d{1,5})?$/i;
const ORG = /^[A-Za-z0-9][\w.-]*(?:\/[A-Za-z0-9][\w.-]*)*$/;

/** A host as typed (`https://git.acme.dev/` too) → `git.acme.dev`, or '' when it is not one. */
function cleanHost(text) {
  const h = String(text || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
  return HOST.test(h) ? h : '';
}

/**
 * { starter, isRepo, clones: [{ name, remote }], guess: { host, org } | null }. `origin(dir)` gives the URL of the git
 * remote of a clone. `starter`: a folder with repos.txt already here (this one or a direct child). `guess`: the forge
 * and namespace most of the clones come from.
 */
async function inspect(folder, origin) {
  const names = (await fs.readdir(folder, { withFileTypes: true }).catch(() => [])).filter(e => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map(e => e.name).sort((a, b) => a.localeCompare(b));
  let found = await starter.exists(path.join(folder, starter.FILES.repos)) ? folder : null;
  const clones = [];
  for (const name of names) {
    const dir = path.join(folder, name);
    if (!found && await starter.exists(path.join(dir, starter.FILES.repos))) found = dir;
    if (starter.REPO_NAME.test(name) && await starter.exists(path.join(dir, '.git'))) clones.push({ name, remote: parseRemote(await origin(dir).catch(() => '')) });
  }
  const count = new Map();
  for (const c of clones) if (c.remote) { const k = c.remote.host + ' ' + c.remote.org; count.set(k, (count.get(k) || 0) + 1); }
  const best = [...count].sort((a, b) => b[1] - a[1])[0];
  return { starter: found, isRepo: await starter.exists(path.join(folder, '.git')), clones, guess: best ? { host: best[0].split(' ')[0], org: best[0].split(' ')[1], count: best[1] } : null };
}

const IGNORED = ['corral.env', 'corral.vault', '.corral/'];

/** The files of a new starter folder: { 'repos.txt', 'corral.env', 'README.md' }. */
function files({ name, host = '', forge = '', org = '', repos = [], fr = false }) {
  const t = (en, f) => (fr ? f : en);
  const env = [];
  if (org) env.push('CORRAL_ORG=' + org);
  if (host && host !== 'github.com') env.push('CORRAL_HOST=' + host);
  if (forge && !KNOWN_HOSTS.has(host)) env.push('CORRAL_FORGE=' + forge);
  return {
    'repos.txt': t('# repositories of the fleet: one name per line, a leading # disables it\n', '# dépôts de la flotte : un nom par ligne, un # en tête le désactive\n') + repos.map(r => r + '\n').join(''),
    'corral.env': t('# corral.env: what this workspace sets differently (never secrets: they go in the vault).\n# Until the starter folder has a git remote, the forge and the organization are said here.\n',
      '# corral.env : ce que cet espace de travail règle différemment (jamais de secret : ils vont dans le coffre).\n# Tant que le dossier de départ n’a pas de remote git, la forge et l’organisation sont dites ici.\n') + env.map(l => l + '\n').join(''),
    'README.md': t(
      `# ${name}\n\nThe starter folder of the fleet${org ? ' of ' + org : ''}: what [Corral](https://github.com/flipova/corral) reads to clone, configure and release its repositories.\n\n- \`repos.txt\`: the repositories, one per line\n- \`corral.*.json\`: the rules shared by the team, when there are some\n- \`corral.env\` and \`corral.vault\`: on each computer only, ignored by git\n\n## Join\n\n1. Install Corral in VS Code.\n2. Corral: **I already have a starter repository**, then the URL of this repository.\n3. Vault: ask for a protected export (\`corral vault export-file\`) and its password, by two different ways.\n`,
      `# ${name}\n\nLe dossier de départ de la flotte${org ? ' ' + org : ''} : ce que [Corral](https://github.com/flipova/corral) lit pour cloner, configurer et publier ses dépôts.\n\n- \`repos.txt\` : les dépôts, un par ligne\n- \`corral.*.json\` : les règles partagées par l’équipe, s’il y en a\n- \`corral.env\` et \`corral.vault\` : sur chaque ordinateur seulement, ignorés par git\n\n## Rejoindre\n\n1. Installer Corral dans VS Code.\n2. Corral : **J’ai déjà un dépôt de départ**, puis l’URL de ce dépôt.\n3. Coffre : demander un export protégé (\`corral vault export-file\`) et son mot de passe, par deux moyens différents.\n`),
  };
}

/** The .gitignore with the files that must stay on the computer; the same text when they are all there. */
function ignore(text) {
  const have = new Set(String(text || '').split(/\r?\n/).map(l => l.trim().replace(/^\//, '')));
  const add = IGNORED.filter(x => !have.has(x) && !have.has(x.replace(/\/$/, '')));
  if (!add.length) return text || '';
  return (text ? text.replace(/\s*$/, '') + '\n\n' : '') + '# corral: configuration (may hold a token), the encrypted vault and the outputs\n' + add.join('\n') + '\n';
}

/** Writes the starter folder `dir`; returns the names written. A file already there stays as it is. */
async function create(dir, options) {
  await fs.mkdir(dir, { recursive: true });
  const wrote = [];
  // the ignore first: corral.env never stands a moment where git would take it
  const at = path.join(dir, '.gitignore'), before = await starter.readText(at), next = ignore(before);
  if (next !== (before || '')) { await starter.writeAtomic(at, next); wrote.push('.gitignore'); }
  for (const [name, text] of Object.entries(files({ name: path.basename(dir), ...options }))) {
    const file = path.join(dir, name);
    if (await starter.exists(file)) continue;
    await starter.writeAtomic(file, text, name === 'corral.env' ? 0o600 : undefined);
    wrote.push(name);
  }
  return wrote;
}

module.exports = { FORGES, KNOWN_HOSTS, HOST, ORG, IGNORED, cleanHost, inspect, files, ignore, create };
