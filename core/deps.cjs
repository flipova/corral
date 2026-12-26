'use strict';
/**
 * The packages of the organization as dependencies: from the npm registry of the forge (a version range, the scope
 * served by npm.pkg.github.com, or by the registry of GitLab, Gitea, Forgejo or a GitHub Enterprise: `placeOf`) or from their git URL. `toRegistry` keeps the git URLs in package.json (corral.gitFallback):
 * the pipeline falls back to them when the registry refuses (ci/lib/node-install), and `toGit` brings them back.
 * The token is never written: .npmrc reads NODE_AUTH_TOKEN from the environment.
 */
const fs = require('node:fs/promises');
const path = require('node:path');

const KINDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
const REGISTRY = 'https://npm.pkg.github.com';
const GITHUB = { host: 'github.com', registry: REGISTRY, publish: REGISTRY };
/**
 * Where the packages of an organization are on a forge: { host, registry, publish }. `publish` is null on GitLab: it
 * publishes to a project (its number is only known by the pipeline, which gives the registry itself).
 */
function placeOf({ kind = 'github', host = 'github.com', org = '' } = {}) {
  if (kind === 'gitlab') return { host, registry: 'https://' + host + '/api/v4/packages/npm/', publish: null };
  if (kind === 'gitea' || kind === 'forgejo') { const registry = 'https://' + host + '/api/packages/' + org + '/npm/'; return { host, registry, publish: registry }; }
  return host === 'github.com' ? GITHUB : { host, registry: 'https://npm.' + host, publish: 'https://npm.' + host };
}
/** owner/repo of a git dependency (github:o/r#x, git+https://github.com/o/r.git#x, git+ssh://git@github.com/o/r.git), or null. */
function gitRepoOf(spec, host = 'github.com') {
  const h = host.replace(/[.\-]/g, '\\$&'), short = host === 'github.com' ? 'github:|' : host === 'gitlab.com' ? 'gitlab:|' : '';
  const m = new RegExp('^(?:' + short + 'git\\+https://' + h + '/|git\\+ssh://git@' + h + '/|https://' + h + '/|git@' + h + ':)([\\w./-]+)/([\\w.-]+?)(?:\\.git)?(?:#.*)?$').exec(String(spec || ''));
  return m ? { owner: m[1], repo: m[2] } : null;
}
const tokenLine = registry => registry.replace(/^https?:/, '').replace(/\/?$/, '/') + ':_authToken=';
const npmrcLines = (scope, at = GITHUB) => [scope + ':registry=' + at.registry, tokenLine(at.registry) + '${NODE_AUTH_TOKEN}'];

/**
 * package.json with the git dependencies of `scope` turned into version ranges. `versionOf(name, {owner, repo})`
 * gives the version to require (the package.json of the sibling repository), or null to leave the dependency alone.
 */
function toRegistry(pkg, { scope, versionOf, at = GITHUB }) {
  const out = JSON.parse(JSON.stringify(pkg));
  const fallback = { ...(out.corral?.gitFallback || {}) };
  const changed = [];
  for (const k of KINDS) for (const [name, spec] of Object.entries(out[k] || {})) {
    if (!name.startsWith(scope + '/')) continue;
    const g = gitRepoOf(spec, at.host);
    if (!g) continue;
    const v = versionOf(name, g);
    if (!v) continue;
    fallback[name] = spec;
    out[k][name] = '^' + v;
    changed.push({ name, from: spec, to: '^' + v });
  }
  if (Object.keys(fallback).length) out.corral = { ...(out.corral || {}), gitFallback: fallback };
  return { pkg: out, changed };
}
/** package.json with the dependencies of corral.gitFallback back on their git URL. */
function toGit(pkg) {
  const out = JSON.parse(JSON.stringify(pkg));
  const fallback = out.corral?.gitFallback || {};
  const changed = [];
  for (const k of KINDS) for (const name of Object.keys(out[k] || {})) if (fallback[name] && out[k][name] !== fallback[name]) { changed.push({ name, from: out[k][name], to: fallback[name] }); out[k][name] = fallback[name]; }
  return { pkg: out, changed };
}
/** The fields a package needs to be published to GitHub Packages from its repository. */
function publishConfig(pkg, { owner, repo, at = GITHUB }) {
  const out = JSON.parse(JSON.stringify(pkg));
  if (at.publish) out.publishConfig = { ...(out.publishConfig || {}), registry: at.publish };
  if (!out.repository || !String(out.repository.url || out.repository).includes(owner + '/' + repo)) out.repository = { type: 'git', url: 'git+https://' + at.host + '/' + owner + '/' + repo + '.git' };
  return out;
}
/** .npmrc with the scope served by GitHub Packages (the other lines kept). */
function npmrcWith(text, scope, at = GITHUB) {
  const lines = String(text || '').split(/\r?\n/).filter(l => l.trim() && !l.startsWith(scope + ':registry=') && !l.startsWith(tokenLine(at.registry)));
  return [...lines, ...npmrcLines(scope, at)].join('\n') + '\n';
}

async function readJson(file) { return JSON.parse(await fs.readFile(file, 'utf8')); }
async function writeJson(file, data, original) {
  const indent = /^\{\n(\s+)"/.exec(original || '')?.[1] || '  ';
  await fs.writeFile(file, JSON.stringify(data, null, indent) + '\n');
}

module.exports = { placeOf, gitRepoOf, toRegistry, toGit, publishConfig, npmrcWith, npmrcLines, REGISTRY, readJson, writeJson, KINDS };
