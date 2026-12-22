'use strict';
/**
 * One source of truth for the version of a repository, so that the numbers of the files never contradict each other.
 *
 *   node, python, rust   the manifest (package.json, pyproject.toml, Cargo.toml): it drives the next release, and
 *                        "Manifests" brings it to the released tag (version-sync)
 *   go, docker, generic  the release tag of the repository: there is no manifest; a VERSION file at the root, when
 *                        there is one, follows the tag the same way
 *   before any tag       corral.product.json "version", the starting number of a generic project only
 *
 * corral.product.json never carries a copy of a version another file owns: such a copy is reported, and dropped by
 * "Align" (the documents read the version from the source of truth, not from the product sheet).
 */
const fs = require('node:fs/promises');
const path = require('node:path');

const read = file => fs.readFile(file, 'utf8').catch(() => null);
const json = async file => { const t = await read(file); try { return t ? JSON.parse(t) : null; } catch { return null; } };
/** `version = "x"` in the first of `sections` ('' = before any section) of a TOML text. */
function tomlVersion(text, sections) {
  let section = '';
  for (const line of String(text || '').split(/\r?\n/)) {
    const h = /^\s*\[{1,2}\s*([^\]]+?)\s*\]{1,2}\s*(?:#.*)?$/.exec(line);
    if (h) { section = h[1]; continue; }
    if (!sections.includes(section)) continue;
    const m = /^\s*version\s*=\s*["']([^"']+)["']/.exec(line);
    if (m) return m[1];
  }
  return null;
}

/** The manifest that declares the version of the project, if any: { file, version }. */
async function manifestVersion(dir, kind) {
  if (kind === 'node') { const p = await json(path.join(dir, 'package.json')); if (typeof p?.version === 'string') return { file: 'package.json', version: p.version }; }
  if (kind === 'python') { const v = tomlVersion(await read(path.join(dir, 'pyproject.toml')), ['project', 'tool.poetry']); if (v) return { file: 'pyproject.toml', version: v }; }
  if (kind === 'rust') { const v = tomlVersion(await read(path.join(dir, 'Cargo.toml')), ['package', 'workspace.package']); if (v) return { file: 'Cargo.toml', version: v }; }
  const plain = (await read(path.join(dir, 'VERSION')))?.trim();
  if (plain && /^v?\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(plain) && !plain.includes('\n')) return { file: 'VERSION', version: plain.replace(/^v/, '') };
  return null;
}

/**
 * { kind, source, version, manifest, product, tag, issues: [{ id, file, version, expected }] }.
 * `latestTag` and `latestVersion` come from the release tags of the repository's series.
 */
async function truth(dir, { latestTag = '', latestVersion = '' } = {}) {
  const kinds = await import('../services/release-kinds.mjs');
  const names = await fs.readdir(dir).catch(() => []);
  const release = await read(path.join(dir, 'corral.release.json'));
  const kind = kinds.detectKind(names, release).kind;
  const manifest = await manifestVersion(dir, kind);
  const sheet = await json(path.join(dir, 'corral.product.json'));
  const product = typeof sheet?.version === 'string' ? sheet.version : null;
  let source = 'none', version = '';
  if (manifest && manifest.file !== 'VERSION') { source = manifest.file; version = manifest.version; }
  else if (latestTag) { source = 'tag'; version = latestVersion; }
  else if (manifest) { source = manifest.file; version = manifest.version; }
  else if (product) { source = 'corral.product.json'; version = product; }
  const issues = [];
  if (product !== null && source !== 'corral.product.json') issues.push({ id: 'product-copy', file: 'corral.product.json', version: product, expected: version, source });
  if (manifest?.file === 'VERSION' && latestTag && manifest.version !== latestVersion) issues.push({ id: 'version-file', file: 'VERSION', version: manifest.version, expected: latestVersion, source: 'tag' });
  return { kind, source, version, manifest, product, tag: latestTag, issues };
}

/** corral.product.json without its copy of the version (the other keys and their order kept). Returns true if changed. */
async function dropProductCopy(dir) {
  const file = path.join(dir, 'corral.product.json');
  const text = await read(file);
  if (!text) return false;
  const data = JSON.parse(text);
  if (!Object.hasOwn(data, 'version')) return false;
  delete data.version;
  await fs.writeFile(file, JSON.stringify(data, null, 2) + '\n');
  return true;
}

module.exports = { truth, manifestVersion, dropProductCopy, tomlVersion };
