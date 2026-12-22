'use strict';
/**
 * The packages of the organization as dependencies: from GitHub Packages (a version range, the scope served by
 * npm.pkg.github.com) or from their git URL. `toRegistry` keeps the git URLs in package.json (corral.gitFallback):
 * the pipeline falls back to them when the registry refuses (ci/lib/node-install), and `toGit` brings them back.
 * The token is never written: .npmrc reads NODE_AUTH_TOKEN from the environment.
 */
const fs = require('node:fs/promises');
const path = require('node:path');

const KINDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
const REGISTRY = 'https://npm.pkg.github.com';
/** owner/repo of a git dependency (github:o/r#x, git+https://github.com/o/r.git#x, git+ssh://git@github.com/o/r.git), or null. */
function gitRepoOf(spec) {
  const m = /^(?:github:|git\+https:\/\/github\.com\/|git\+ssh:\/\/git@github\.com\/|https:\/\/github\.com\/|git@github\.com:)([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:#.*)?$/.exec(String(spec || ''));
  return m ? { owner: m[1], repo: m[2] } : null;
}
const npmrcLines = scope => [scope + ':registry=' + REGISTRY, '//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}'];

/**
 * package.json with the git dependencies of `scope` turned into version ranges. `versionOf(name, {owner, repo})`
 * gives the version to require (the package.json of the sibling repository), or null to leave the dependency alone.
 */
function toRegistry(pkg, { scope, versionOf }) {
  const out = JSON.parse(JSON.stringify(pkg));
  const fallback = { ...(out.corral?.gitFallback || {}) };
  const changed = [];
  for (const k of KINDS) for (const [name, spec] of Object.entries(out[k] || {})) {
    if (!name.startsWith(scope + '/')) continue;
    const g = gitRepoOf(spec);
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
function publishConfig(pkg, { owner, repo }) {
  const out = JSON.parse(JSON.stringify(pkg));
  out.publishConfig = { ...(out.publishConfig || {}), registry: REGISTRY };
  if (!out.repository || !String(out.repository.url || out.repository).includes(owner + '/' + repo)) out.repository = { type: 'git', url: 'git+https://github.com/' + owner + '/' + repo + '.git' };
  return out;
}
/** .npmrc with the scope served by GitHub Packages (the other lines kept). */
function npmrcWith(text, scope) {
  const lines = String(text || '').split(/\r?\n/).filter(l => l.trim() && !l.startsWith(scope + ':registry=') && !l.startsWith('//npm.pkg.github.com/'));
  return [...lines, ...npmrcLines(scope)].join('\n') + '\n';
}

async function readJson(file) { return JSON.parse(await fs.readFile(file, 'utf8')); }
async function writeJson(file, data, original) {
  const indent = /^\{\n(\s+)"/.exec(original || '')?.[1] || '  ';
  await fs.writeFile(file, JSON.stringify(data, null, indent) + '\n');
}

module.exports = { gitRepoOf, toRegistry, toGit, publishConfig, npmrcWith, npmrcLines, REGISTRY, readJson, writeJson, KINDS };
