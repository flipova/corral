'use strict';
/**
 * What Corral knows without being told. `derive`: what the git remote of the starter folder says (organization, host,
 * kind of forge, protocol, name of the repository), read each time and never copied into corral.env, so it cannot go
 * stale. `detect`: what is worth writing there, because nothing else holds it: the owner, from the account signed in.
 * Never a secret, never a guess: a key nothing can tell is left out.
 */
const { parseRemote } = require('./fleetforge.cjs');
const envfile = require('./envfile.cjs');

const KNOWN_FORGES = { 'github.com': 'github', 'gitlab.com': 'gitlab', 'codeberg.org': 'forgejo', 'gitea.com': 'gitea' };

/** { KEY: value } from the URL of the starter's git remote ('' when it has none). */
function derive(origin = '') {
  const remote = parseRemote(origin);
  if (!remote) return {};
  const kind = KNOWN_FORGES[remote.host.toLowerCase()];
  return {
    CORRAL_ORG: remote.org, CORRAL_HOST: remote.host, ...(kind ? { CORRAL_FORGE: kind } : {}),
    CORRAL_GIT_PROTOCOL: /^(?:ssh:\/\/|[\w.-]+@[\w.-]+:)/.test(origin) ? 'ssh' : 'https',
    CORRAL_STARTER_REPO: remote.repo,
  };
}

/** What to write in corral.env: [{ key, value, from }]. `login`: the account signed in on the forge (may be ''). */
function detect({ login = '' } = {}) {
  return login && /^[\w.-]+$/.test(login) ? [{ key: 'CORRAL_OWNER', value: '@' + login, from: 'forge account' }] : [];
}

/** A new corral.env: a short header, then the detected keys, each with where it comes from. */
function render(entries) {
  let text = '# corral.env: what this workspace sets differently (never secrets: they go in the vault).\n# The organization and the forge come from the git remote; the Environment screen shows every key and its source.\n';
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

module.exports = { derive, detect, render, missing };
