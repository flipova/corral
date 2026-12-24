/**
 * The manifests of the checked-out project brought to one version, in the runner (`new version` job of the pipeline),
 * whatever the forge (it only reads and writes files; the job commits). Bundled into the pipeline by
 * scripts/build-version-sync.mjs into ci/lib/version-sync/version-sync.bundle (CommonJS, run as a .cjs copy);
 * reads VERSION and CORRAL_VERSION_SYNC=1 from the environment.
 *
 * 1. Corral's version-sync for the kinds whose versions hang together: node (package.json of the root and of every
 *    workspace, the ranges between them, package-lock.json / npm-shrinkwrap.json), rust (Cargo.toml, Cargo.lock),
 *    python (pyproject.toml in PEP 440 spelling, setup.cfg, uv.lock), a VERSION file.
 * 2. The updaters of release-please (Google, Apache-2.0: maintained and tested on real projects) for every other
 *    manifest found in the tree: Maven pom.xml, .NET project files and Directory.Build.props, composer.json,
 *    pubspec.yaml, Helm Chart.yaml, Expo app.json, mix.exs, R DESCRIPTION, MODULE.bazel, Ruby version.rb, setup.py,
 *    deno.json / jsr.json, a browser extension manifest.json; Gradle (build.gradle, build.gradle.kts,
 *    gradle.properties) by its `version` line.
 * 3. What the project names itself in corral.release.json: "versionFiles": [{ "path", "type": "json" | "yaml" |
 *    "toml" | "xml" | "generic", "jsonpath" | "xpath" }]; a "generic" file marks its lines with x-release-please-version
 *    (or a block between x-release-please-start-version and x-release-please-end).
 */
import { readFileSync, readdirSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { planVersionSync } from '../version-sync.mjs';
import { detectKind } from '../release-kinds.mjs';
import { Version } from 'release-please/build/src/version.js';
import { PomXml } from 'release-please/build/src/updaters/java/pom-xml.js';
import { CsProj } from 'release-please/build/src/updaters/dotnet/csproj.js';
import { PubspecYaml } from 'release-please/build/src/updaters/dart/pubspec-yaml.js';
import { ChartYaml } from 'release-please/build/src/updaters/helm/chart-yaml.js';
import { AppJson } from 'release-please/build/src/updaters/expo/app-json.js';
import { ElixirMixExs } from 'release-please/build/src/updaters/elixir/elixir-mix-exs.js';
import { DescriptionUpdater } from 'release-please/build/src/updaters/r/description.js';
import { ModuleBazel } from 'release-please/build/src/updaters/bazel/module-bazel.js';
import { VersionRB } from 'release-please/build/src/updaters/ruby/version-rb.js';
import { SetupPy } from 'release-please/build/src/updaters/python/setup-py.js';
import { GenericJson } from 'release-please/build/src/updaters/generic-json.js';
import { GenericYaml } from 'release-please/build/src/updaters/generic-yaml.js';
import { GenericToml } from 'release-please/build/src/updaters/generic-toml.js';
import { GenericXml } from 'release-please/build/src/updaters/generic-xml.js';
import { Generic } from 'release-please/build/src/updaters/generic.js';

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'target', 'vendor', '.venv', 'venv', 'out', 'coverage', '.next', '.expo', 'android', 'ios', '.gradle', 'bin', 'obj']);
const quiet = { info() {}, warn() {}, error() {}, debug() {}, trace() {} };

/** Every file of the tree (a few levels, the usual build and dependency folders left out). */
function walk(root, depth = 5, dir = '', out = []) {
  let entries = [];
  try { entries = readdirSync(join(root, dir), { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) { if (depth > 0 && !SKIP.has(e.name) && !e.name.startsWith('.')) walk(root, depth - 1, rel, out); }
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

/** The updater of release-please for one file, by its name (and content when the name is ambiguous); null when none applies. */
export function updaterFor(path, text, version, { files = [], read = () => null } = {}) {
  const name = basename(path);
  const opts = { version };
  const json = () => { try { return JSON.parse(text); } catch { return null; } };
  if (name === 'pom.xml') return new PomXml(version);
  if (/\.(cs|fs|vb)proj$/.test(name) || name === 'Directory.Build.props') return /<Version>/.test(text) ? new CsProj(opts) : null;
  if (name === 'pubspec.yaml') return /^version:/m.test(text) ? new PubspecYaml(opts) : null;
  if (name === 'Chart.yaml') return new ChartYaml(opts);
  if (name === 'mix.exs') return /version:\s*"/.test(text) ? new ElixirMixExs(opts) : null;
  if (name === 'DESCRIPTION' && /^Package:/m.test(text)) return new DescriptionUpdater(opts);
  if (name === 'MODULE.bazel') return /version\s*=\s*"/.test(text) ? new ModuleBazel(opts) : null;
  if (name === 'version.rb' && /(^|\/)lib\//.test(path)) return new VersionRB(opts);
  if (name === 'setup.py' && !files.includes('pyproject.toml')) return /version\s*=/.test(text) ? new SetupPy(opts) : null;
  if (name === 'app.json') {
    const j = json();
    if (!j?.expo?.version) return null;
    let sdk;
    try { const range = JSON.parse(read('package.json') || '{}').dependencies?.expo; const m = /(\d+)\.(\d+)\.(\d+)/.exec(range || ''); if (m) sdk = Version.parse(`${m[1]}.${m[2]}.${m[3]}`); } catch { /* no SDK */ }
    return j.expo.android?.versionCode && !sdk ? null : new AppJson({ version, expoSDKVersion: sdk });
  }
  if (['composer.json', 'deno.json', 'jsr.json'].includes(name)) return typeof json()?.version === 'string' ? new GenericJson('$.version', version) : null;
  // a browser extension: its version is dotted numbers only, a pre-release is not written there
  if (name === 'manifest.json') { const j = json(); return j?.manifest_version && typeof j.version === 'string' && !version.preRelease ? new GenericJson('$.version', version) : null; }
  return null;
}

/** Gradle: the `version` of the build script or of gradle.properties. */
function gradle(path, text, v) {
  const name = basename(path);
  if (name === 'gradle.properties') return text.replace(/^(\s*version\s*=\s*)\S+\s*$/m, `$1${v}`);
  if (name === 'build.gradle' || name === 'build.gradle.kts') return text.replace(/^(\s*version\s*=\s*)(["'])[^"']*\2/m, `$1$2${v}$2`);
  return null;
}

/** The updater of a file the project names in corral.release.json. */
function declared(entry, version) {
  if (entry.type === 'json') return new GenericJson(entry.jsonpath || '$.version', version);
  if (entry.type === 'yaml') return new GenericYaml(entry.jsonpath || '$.version', version);
  if (entry.type === 'toml') return new GenericToml(entry.jsonpath || '$.version', version);
  if (entry.type === 'xml') return new GenericXml(entry.xpath, version);
  return new Generic({ version });
}

/** dry: nothing written, the changes returned ({ path, from, to, content }) for a review first (the Manifests action of Corral). */
export async function syncAll(root, raw, { dry = false } = {}) {
  const read = (name) => { try { return readFileSync(join(root, name), 'utf8'); } catch { return null; } };
  const list = (dir) => { try { return readdirSync(join(root, dir || '.'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };
  const lines = [];
  const done = new Set();
  const changes = [];
  const write = (path, before, after, from = '', to = raw) => {
    if (after == null || after === before) return false;
    if (!dry) writeFileSync(join(root, path), after);
    done.add(path); changes.push({ path, from, to, content: after });
    return true;
  };
  const releaseJson = read('corral.release.json');
  const { kind } = detectKind(readdirSync(root), releaseJson);
  const plan = await planVersionSync(kind, raw, read, list);
  for (const c of plan.changes) { write(c.path, null, c.content, c.from, c.to); lines.push(`${c.path}: ${c.from} -> ${c.to}`); }
  for (const s of plan.skipped) lines.push(`${s.path}: left as it is (${s.reason})`);
  const version = Version.parse(raw);
  const files = walk(root);
  for (const path of files) {
    if (done.has(path)) continue;
    const text = read(path);
    if (text == null) continue;
    let after = gradle(path, text, raw);
    if (after == null) {
      const u = updaterFor(path, text, version, { files, read });
      if (!u) continue;
      try { after = u.updateContent(text, quiet); } catch (e) { lines.push(`${path}: left as it is (${e.message})`); continue; }
    }
    if (write(path, text, after)) lines.push(`${path}: -> ${raw}`);
  }
  let extra = [];
  try { extra = JSON.parse(releaseJson || '{}').versionFiles || []; } catch { lines.push('corral.release.json: not valid JSON, versionFiles ignored'); }
  for (const e of Array.isArray(extra) ? extra : []) {
    const path = String(e?.path || '');
    if (!path || path.includes('..') || !existsSync(join(root, path))) { lines.push(`${path || '(no path)'}: named in versionFiles, not found`); continue; }
    const text = read(path);
    try { if (write(path, text, declared(e, version).updateContent(text, quiet))) lines.push(`${path}: -> ${raw} (versionFiles)`); } catch (err) { lines.push(`${path}: left as it is (${err.message})`); }
  }
  return { kind, declared: plan.declared, changed: [...done], changes, skipped: plan.skipped, lines };
}

if (process.env.VERSION && process.env.CORRAL_VERSION_SYNC === '1') (async () => {
  const r = await syncAll(process.cwd(), process.env.VERSION);
  for (const l of r.lines) console.log(l);
  if (!r.changed.length) console.log(`${r.kind}: every file that declares a version already says ${process.env.VERSION} (or the tag is the version)`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${r.changed.length}\n`);
})().catch((e) => { console.log(`::warning title=new version::the manifests could not be brought to the version (${e.message}): deliver stamps it in the build`); });
