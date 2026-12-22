'use strict';
/**
 * What corral.env can already say, read from what is there: the git remote of the starter (organization, forge host,
 * protocol, name of the starter repository), the forge account signed in, the legal profile, the assets pack.
 * Never a secret, never a value that is only a guess: a key nothing can tell is left out.
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const { parseRemote } = require('./fleetforge.cjs');
const envfile = require('./envfile.cjs');

const KNOWN_FORGES = { 'github.com': 'github', 'gitlab.com': 'gitlab', 'codeberg.org': 'forgejo', 'gitea.com': 'gitea' };

async function readJson(file) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return null; }
}

/**
 * `facts`: { starter, origin (URL of the starter's remote, may be ''), login (signed-in account on the forge, may be ''),
 *   pack (folder of the assets pack, may be null) }. Returns [{ key, value, from }].
 */
async function detect({ starter, origin = '', login = '', pack = null }) {
  const out = [];
  const add = (key, value, from) => { if (value && !/[\r\n]/.test(value)) out.push({ key, value: String(value), from }); };
  const remote = parseRemote(origin);
  if (remote) {
    add('CORRAL_ORG', remote.org, 'git remote');
    add('CORRAL_HOST', remote.host, 'git remote');
    if (KNOWN_FORGES[remote.host.toLowerCase()]) add('CORRAL_FORGE', KNOWN_FORGES[remote.host.toLowerCase()], 'git remote');
    add('CORRAL_GIT_PROTOCOL', /^(?:ssh:\/\/|[\w.-]+@[\w.-]+:)/.test(origin) ? 'ssh' : 'https', 'git remote');
    add('CORRAL_STARTER_REPO', remote.repo, 'git remote');
  }
  if (login && /^[\w.-]+$/.test(login)) add('CORRAL_OWNER', '@' + login, 'forge account');
  const legal = await readJson(path.join(starter, 'legal', 'profile.json'));
  const holder = legal?.legalName || legal?.name || legal?.holder;
  if (typeof holder === 'string') add('CORRAL_LICENSE_HOLDER', holder.trim(), 'legal/profile.json');
  if (pack) add('CORRAL_ASSETS', path.relative(starter, pack).split(path.sep).join('/') || '.', 'assets pack');
  return out;
}

/** A new corral.env: a short header, then the detected keys, each with where it comes from. */
function render(entries) {
  let text = '# corral.env: settings of this workspace (never secrets: they go in the vault).\n# Written by Corral from what it could detect; change or complete it from the Environment screen.\n';
  let from = '';
  for (const e of entries) {
    if (e.from !== from) { text += '\n# from the ' + e.from + '\n'; from = e.from; }
    text = envfile.set(text, e.key, e.value);
  }
  return text;
}

/** Only the keys the current text does not set: an existing value always wins. */
function missing(text, entries) {
  const current = envfile.parse(text || '');
  return entries.filter(e => !current[e.key]);
}

module.exports = { detect, render, missing };
