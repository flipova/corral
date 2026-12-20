import { detectFromRoot, parseToml } from './ecosystem.mjs';
/** One entry per kind of project: the data that differs; the behaviour lives in the functions below. */
export const KINDS = {
    node: { label: 'Node.js (npm)', registry: 'npm', codeql: 'javascript-typescript', tag: 'scoped' },
    python: { label: 'Python (PyPI)', registry: 'pypi', codeql: 'python', tag: 'scoped' },
    rust: { label: 'Rust (crates.io)', registry: 'crates', codeql: null, tag: 'scoped' },
    go: { label: 'Go module', registry: 'goproxy', codeql: 'go', tag: 'v' },
    docker: { label: 'Container image (ghcr.io)', registry: null, codeql: null, tag: 'scoped' },
    generic: { label: 'Other (scripts)', registry: null, codeql: null, tag: 'scoped' },
};
export const KIND_IDS = Object.keys(KINDS);
const isKind = (id) => Object.hasOwn(KINDS, id);
/**
 * Registries a project of kind `generic` can declare in corral.release.json, `{"kind": "generic", "registry": "rubygems", "name": "my-gem"}`-
 * so that Corral reads the publication back (is the version there?) although the delivery itself is the project's own script.
 */
export const DECLARABLE_REGISTRIES = { npm: 'npm', pypi: 'PyPI', crates: 'crates.io', goproxy: 'the Go proxy', rubygems: 'RubyGems', nuget: 'NuGet', packagist: 'Packagist', maven: 'Maven Central' };
export const registryLabel = (id) => DECLARABLE_REGISTRIES[id] ?? id;
/** { registry, name, error? } declared in corral.release.json for a generic project, or null. */
export function declaredPublication(override) {
    let j = null;
    try {
        j = override ? JSON.parse(override) : null;
    }
    catch {
        j = null;
    }
    if (!j || j.kind !== 'generic' || !j.registry)
        return null;
    if (!DECLARABLE_REGISTRIES[j.registry])
        return { registry: null, name: null, error: `unknown registry “${j.registry}” in corral.release.json (${Object.keys(DECLARABLE_REGISTRIES).join(', ')})` };
    if (typeof j.name !== 'string' || !j.name.trim())
        return { registry: null, name: null, error: `corral.release.json declares registry “${j.registry}” but no "name"` };
    return { registry: j.registry, name: j.name.trim() };
}
const OF_ECOSYSTEM = { node: 'node', python: 'python', rust: 'rust', go: 'go' };
/** The kind of a repository from its root file names; `override` is the content of corral.release.json, if any. */
export function detectKind(rootNames, override) {
    let declared = null;
    try {
        declared = override ? JSON.parse(override).kind : null;
    }
    catch {
        declared = null;
    }
    if (declared)
        return isKind(declared) ? { kind: declared, source: 'corral.release.json' } : { kind: 'generic', source: 'corral.release.json', error: `unknown kind “${declared}” (${KIND_IDS.join(', ')})` };
    const found = detectFromRoot(rootNames);
    const main = found.find((id) => id !== 'docker');
    if (main && OF_ECOSYSTEM[main])
        return { kind: OF_ECOSYSTEM[main], source: 'detected' };
    if (main)
        return { kind: 'generic', source: 'detected', note: `${main} has no built-in delivery: scripts/ci-verify.sh and scripts/ci-deliver.sh are used` };
    if (found.includes('docker'))
        return { kind: 'docker', source: 'detected' };
    return { kind: 'generic', source: 'detected' };
}
/** Python's spelling of a pre-release: 3.1.0-alpha.1 → 3.1.0a1. */
export const pep440 = (v) => String(v).replace(/-alpha\.?(\d+)/, 'a$1').replace(/-beta\.?(\d+)/, 'b$1').replace(/-rc\.?(\d+)/, 'rc$1');
const normalizePypi = (n) => String(n).toLowerCase().replace(/[-_.]+/g, '-');
/** The version as the registry spells it. */
export const registryVersion = (kind, bare) => (kind === 'python' ? pep440(bare) : kind === 'go' ? `v${bare}` : bare);
/** The git tag of a version: `@org/repo@1.2.3`, except Go modules, which require `v1.2.3`. */
export const tagFor = (kind, org, repo, bare) => (KINDS[kind].tag === 'v' ? `v${bare}` : `@${org}/${repo}@${bare}`);
/** What is published: { name, private?, registry } from the repository's own files. `read(path)` → text | null. */
export async function packageInfo(kind, read, { org, repo }) {
    const registry = KINDS[kind].registry;
    if (kind === 'node') {
        let p = null;
        try {
            p = JSON.parse((await read('package.json')) ?? 'null');
        }
        catch {
            p = { __invalid: true };
        }
        return { name: p?.name ?? null, private: Boolean(p?.private), invalid: Boolean(p?.__invalid), missing: p == null, scripts: p?.scripts ?? {}, registry };
    }
    if (kind === 'python') {
        const t = parseToml(await read('pyproject.toml'));
        const name = (t.project ?? t.tool?.poetry)?.name;
        return { name: name ? normalizePypi(name) : null, registry };
    }
    if (kind === 'rust')
        return { name: parseToml(await read('Cargo.toml')).package?.name ?? null, registry };
    if (kind === 'go')
        return { name: /^\s*module\s+(\S+)/m.exec((await read('go.mod')) ?? '')?.[1] ?? null, registry };
    if (kind === 'docker')
        return { name: `ghcr.io/${org}/${repo}`.toLowerCase(), registry };
    return { name: null, registry };
}
/** What the repository must provide for this kind, as checks. `has(path)` → Promise<boolean>. */
export async function contractChecks(kind, info, has, { deliverDeclared = false, notPublished = null } = {}) {
    const ok = (id, label, detail) => ({ id, status: 'ok', label, detail, fix: '' });
    const fail = (id, label, detail, fix = '', actions) => ({ id, status: 'fail', label, detail, fix, ...(actions ? { actions } : {}) });
    const warn = (id, label, detail, fix = '') => ({ id, status: 'warn', label, detail, fix });
    const out = [];
    const verifySh = await has('scripts/ci-verify.sh');
    const deliverSh = await has('scripts/ci-deliver.sh');
    const L = 'project contract';
    if (kind === 'node') {
        if (info.missing)
            return [fail('scripts', L, 'no package.json: this is not a Node project (or add corral.release.json {"kind": …})')];
        if (info.invalid)
            return [fail('scripts', L, 'package.json is not valid JSON')];
        if (info.private && notPublished != null)
            out.push(ok('scripts', L, 'private package, not published: the tag and the GitHub release are the delivery'));
        else if (info.private && deliverDeclared)
            out.push(ok('scripts', L, 'private package: its delivery is the one declared in ci/ci.yml, not npm publish'));
        else if (info.private) {
            const contract = await has('ci/ci.yml');
            out.push(fail('scripts', L, 'package.json has "private": true: the model’s npm publish refuses it, and no other delivery is declared', 'declare where this project is delivered (private npm, GitHub Packages, Cloudflare, a container…) in ci/ci.yml, declare that it is not published (deliver: skip: reason), or remove "private"', contract
                ? [{ label: 'Deliver privately on npm', argv: ['ci', 'add', 'npm-publish-private'] }, { label: 'Deliver on GitHub Packages', argv: ['ci', 'add', 'publish-github-packages'] }, { label: 'Deliver on Cloudflare Workers', argv: ['ci', 'add', 'cloudflare-workers'] }]
                : [{ label: 'Create the CI contract (ci/ci.yml)', argv: ['ci', 'init', '--yes'] }]));
        }
        const s = info.scripts ?? {};
        const verifies = s['ci:verify'] || ['lint', 'typecheck', 'test', 'build'].some((n) => s[n]);
        out.push(verifies ? ok('verify', 'verification', s['ci:verify'] ? 'npm script ci:verify' : 'default chain: lint, typecheck, test, build (the scripts that exist)') : warn('verify', 'verification', 'no ci:verify and no lint/typecheck/test/build script: nothing proves this code fit to ship', 'add an npm script ci:verify'));
        out.push(notPublished != null ? ok('deliver', 'delivery', `not published to a registry (${notPublished})`) : deliverDeclared ? ok('deliver', 'delivery', 'declared in ci/ci.yml') : ok('deliver', 'delivery', s['ci:deliver'] ? 'npm script ci:deliver -- --tag <channel>' : 'default: npm publish --provenance --access public --tag <channel>'));
        return out;
    }
    const need = { python: ['pyproject.toml', 'a pyproject.toml (the version is stamped there; or provide scripts/ci-deliver.sh)'], rust: ['Cargo.toml', 'a Cargo.toml'], go: ['go.mod', 'a go.mod'], docker: ['Dockerfile', 'a Dockerfile'] }[kind];
    if (need) {
        const present = await has(need[0]);
        out.push(present || (kind === 'python' && deliverSh) ? ok('manifest', L, need[0]) : fail('manifest', L, `needs ${need[1]}`));
        if (kind !== 'go' && kind !== 'docker' && present && !info.name && !deliverSh)
            out.push(fail('manifest-name', L, `no package name found in ${need[0]}`));
    }
    out.push(verifySh ? ok('verify', 'verification', 'scripts/ci-verify.sh') : kind === 'generic' ? warn('verify', 'verification', 'no scripts/ci-verify.sh: nothing proves this code fit to ship', 'add scripts/ci-verify.sh') : ok('verify', 'verification', `default for ${kind} (override with scripts/ci-verify.sh)`));
    out.push(notPublished != null ? ok('deliver', 'delivery', `not published to a registry (${notPublished})`) : deliverSh ? ok('deliver', 'delivery', 'scripts/ci-deliver.sh') : kind === 'generic' ? ok('deliver', 'delivery', 'none: the tag and the GitHub release are the delivery') : ok('deliver', 'delivery', `default for ${kind} (override with scripts/ci-deliver.sh)`));
    return out;
}
