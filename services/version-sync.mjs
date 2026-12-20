/**
 * Version sync: the tag is the version, and the files that DECLARE a version must say the same thing.
 *
 * The pipeline stamps the tag's version into the build inside the runner (nothing committed), so the manifests at the head of the
 * default branch keep an old number forever (package.json 2.4.4 while 3.1.0 is released). This module computes, for one kind of
 * project, the exact edits that bring every file declaring the version to the released one. Pure: files are read through a
 * callback, nothing is written here. The engine commits the result (one commit, or one pull request when the branch is protected).
 *
 *   node     package.json, package-lock.json / npm-shrinkwrap.json (root + workspaces), workspace package.json files, and the
 *            ranges between workspaces of the same repository
 *   rust     Cargo.toml ([package] or [workspace.package]), Cargo.lock (the crate itself)
 *   python   pyproject.toml ([project] or [tool.poetry], PEP 440 spelling), setup.cfg, uv.lock (the project itself)
 *   all      a VERSION file at the root, when it holds one version
 *   go, docker, generic: the tag IS the version, nothing to edit (except VERSION)
 *
 * What is NOT edited, on purpose: a dynamic version (setuptools-scm, hatch-vcs: the tag drives it), a Cargo workspace whose members
 * carry their own version, yarn/pnpm lock files (they hold no version of the project itself).
 */
import { editJson } from './manifest-edit.mjs';
import { parseToml } from './ecosystem.mjs';
import { pep440 } from './release-kinds.mjs';
const NL = (s) => (s.includes('\r\n') ? '\r\n' : '\n');
/** Replaces `key = "x"` inside the first section named one of `sections` ('' = the top of the file); returns the new text and the old value. */
function editTomlKey(text, sections, key, value) {
    const eol = NL(text);
    const lines = text.split(/\r?\n/);
    let section = '';
    for (let i = 0; i < lines.length; i++) {
        const h = /^\s*\[{1,2}\s*([^\]]+?)\s*\]{1,2}\s*(#.*)?$/.exec(lines[i]);
        if (h) {
            section = h[1];
            continue;
        }
        if (!sections.includes(section))
            continue;
        const m = new RegExp(`^(\\s*${key}\\s*=\\s*)(["'])([^"']*)\\2(.*)$`).exec(lines[i]);
        if (m) {
            if (m[3] === value)
                return { text, from: m[3] };
            lines[i] = `${m[1]}"${value}"${m[4]}`;
            return { text: lines.join(eol), from: m[3] };
        }
    }
    return null;
}
/** `[[package]]` blocks of a Cargo.lock / uv.lock: the one called `name` (without a registry/git source unless `local`), its version replaced. */
function editLockPackage(text, name, value, { local }) {
    const eol = NL(text);
    const lines = text.split(/\r?\n/);
    let from = null;
    for (let i = 0; i < lines.length; i++) {
        if (!/^\[\[package\]\]\s*$/.test(lines[i]))
            continue;
        let end = i + 1;
        while (end < lines.length && !/^\[/.test(lines[end]))
            end++;
        const block = lines.slice(i + 1, end);
        const n = block.findIndex((l) => new RegExp(`^name\\s*=\\s*"${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s*$`).test(l));
        if (n < 0) {
            i = end - 1;
            continue;
        }
        const src = block.find((l) => /^source\s*=/.test(l));
        const isLocal = !src || /editable|virtual|path\s*=/.test(src);
        if (local && !isLocal) {
            i = end - 1;
            continue;
        }
        const v = block.findIndex((l) => /^version\s*=\s*"/.test(l));
        if (v < 0)
            return null;
        from = /"([^"]*)"/.exec(block[v] ?? '')?.[1] ?? '';
        if (from === value)
            return { text, from };
        lines[i + 1 + v] = `version = "${value}"`;
        return { text: lines.join(eol), from };
    }
    return null;
}
/** Workspace directories of a package.json (`workspaces: ["packages/*"]` or `{ packages: [...] }`), read through `list(dir)` → names. */
async function workspaceDirs(pkg, list) {
    const globs = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages ?? [];
    const dirs = [];
    for (const g of globs) {
        const clean = String(g).replace(/^\.\//, '').replace(/\/$/, '');
        if (clean.endsWith('/*')) {
            const dir = clean.slice(0, -2);
            for (const n of (await list(dir)) ?? [])
                dirs.push(`${dir}/${n}`);
        }
        else if (!/[*?{]/.test(clean))
            dirs.push(clean);
    }
    return dirs;
}
const SKIP_RANGE = /^(\*|workspace:|file:|link:|git|https?:)/;
/**
 * The edits that bring the declared version of a project to `version` (bare, e.g. 3.1.0 or 3.1.0-alpha.2).
 * `read(path)` → text | null; `list(dir)` → names | null. Returns { changes: [{ path, content, from, to }], skipped: [{ path, reason }], declared }.
 * `declared` is the version the main manifest says now (null when the kind has none).
 */
export async function planVersionSync(kind, version, read, list = async () => null, { name = null } = {}) {
    const changes = [];
    const skipped = [];
    let declared = null;
    const put = (path, from, to, content) => { if (content != null && from !== to)
        changes.push({ path, content, from, to }); };
    if (kind === 'node') {
        const rootText = await read('package.json');
        let root = null;
        try {
            root = rootText ? JSON.parse(rootText) : null;
        }
        catch {
            root = null;
        }
        if (rootText && !root)
            skipped.push({ path: 'package.json', reason: 'not valid JSON' });
        if (root) {
            const dirs = await workspaceDirs(root, list);
            const members = []; // { path (dir or ''), name, text }
            members.push({ dir: '', name: root.name, text: rootText ?? '' });
            for (const d of dirs) {
                const t = await read(`${d}/package.json`);
                if (t == null)
                    continue;
                let j = null;
                try {
                    j = JSON.parse(t);
                }
                catch {
                    skipped.push({ path: `${d}/package.json`, reason: 'not valid JSON' });
                    continue;
                }
                members.push({ dir: d, name: j.name, text: t });
            }
            const names = new Set(members.map((m) => m.name).filter((n) => Boolean(n)));
            declared = root.version ?? null;
            for (const m of members) {
                const path = m.dir ? `${m.dir}/package.json` : 'package.json';
                const j = JSON.parse(m.text);
                // a workspace without a version, or the root of a private monorepo that never had one, keeps not having one
                if (j.version === undefined && m.dir === '') {
                    skipped.push({ path, reason: 'no "version" field' });
                }
                const r = editJson(m.text, (d) => {
                    if (d.version !== undefined)
                        d.version = version;
                    for (const f of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
                        for (const dep of Object.keys(d[f] ?? {}))
                            if (names.has(dep) && !SKIP_RANGE.test(d[f][dep]))
                                d[f][dep] = d[f][dep].startsWith('~') ? `~${version}` : d[f][dep] === version ? version : `^${version}`;
                    }
                });
                if (r.error) {
                    skipped.push({ path, reason: r.error });
                    continue;
                }
                if (r.text !== m.text)
                    changes.push({ path, content: r.text ?? '', from: j.version ?? '(none)', to: version });
            }
            for (const lockName of ['package-lock.json', 'npm-shrinkwrap.json']) {
                const t = await read(lockName);
                if (t == null)
                    continue;
                const r = editJson(t, (d) => {
                    if (d.version !== undefined)
                        d.version = version;
                    const pk = d.packages ?? {};
                    for (const m of members) {
                        const key = m.dir;
                        const e = pk[key];
                        if (!e)
                            continue;
                        if (e.version !== undefined)
                            e.version = version;
                        for (const f of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
                            for (const dep of Object.keys(e[f] ?? {}))
                                if (names.has(dep) && !SKIP_RANGE.test(e[f][dep]))
                                    e[f][dep] = e[f][dep].startsWith('~') ? `~${version}` : e[f][dep] === version ? version : `^${version}`;
                        }
                    }
                });
                if (r.error) {
                    skipped.push({ path: lockName, reason: r.error });
                    continue;
                }
                if (r.text !== t)
                    changes.push({ path: lockName, content: r.text ?? '', from: JSON.parse(t).version ?? '(none)', to: version });
            }
        }
    }
    else if (kind === 'rust') {
        const t = await read('Cargo.toml');
        if (t != null) {
            const toml = parseToml(t);
            const own = toml.package && !(toml.package.version && typeof toml.package.version === 'object');
            let r = own ? editTomlKey(t, ['package'], 'version', version) : null;
            if (!r && toml.workspace?.package)
                r = editTomlKey(t, ['workspace.package'], 'version', version);
            if (!r)
                skipped.push({ path: 'Cargo.toml', reason: toml.workspace && !toml.package ? 'a workspace whose members carry their own version' : 'no version in [package]' });
            else {
                declared = r.from;
                put('Cargo.toml', r.from, version, r.text);
                const crate = toml.package?.name ?? name;
                const lock = await read('Cargo.lock');
                if (lock != null && crate) {
                    const l = editLockPackage(lock, crate, version, { local: true });
                    if (l)
                        put('Cargo.lock', l.from, version, l.text);
                }
            }
        }
    }
    else if (kind === 'python') {
        const spelled = pep440(version);
        const t = await read('pyproject.toml');
        if (t != null) {
            const toml = parseToml(t);
            const dynamic = Array.isArray(toml.project?.dynamic) && toml.project.dynamic.includes('version');
            if (dynamic)
                skipped.push({ path: 'pyproject.toml', reason: 'dynamic version: the tag drives it (setuptools-scm, hatch-vcs…)' });
            else {
                const r = editTomlKey(t, ['project'], 'version', spelled) ?? editTomlKey(t, ['tool.poetry'], 'version', spelled);
                if (!r)
                    skipped.push({ path: 'pyproject.toml', reason: 'no static version in [project] or [tool.poetry]' });
                else {
                    declared = r.from;
                    put('pyproject.toml', r.from, spelled, r.text);
                    const project = name ?? toml.project?.name ?? toml.tool?.poetry?.name;
                    const lock = await read('uv.lock');
                    if (lock != null && project) {
                        const norm = String(project).toLowerCase().replace(/[-_.]+/g, '-');
                        const l = editLockPackage(lock, norm, spelled, { local: true });
                        if (l)
                            put('uv.lock', l.from, spelled, l.text);
                    }
                }
            }
        }
        const cfg = await read('setup.cfg');
        if (cfg != null) {
            const eol = NL(cfg);
            const lines = cfg.split(/\r?\n/);
            let sec = '';
            for (let i = 0; i < lines.length; i++) {
                const h = /^\s*\[([^\]]+)\]/.exec(lines[i]);
                if (h) {
                    sec = h[1];
                    continue;
                }
                const m = sec === 'metadata' ? /^(\s*version\s*=\s*)(\S[^#]*?)\s*$/.exec(lines[i]) : null;
                if (m && !/^(attr|file):/.test(m[2])) {
                    if (m[2] !== spelled) {
                        lines[i] = `${m[1]}${spelled}`;
                        put('setup.cfg', m[2], spelled, lines.join(eol));
                    }
                    break;
                }
            }
        }
    }
    // a VERSION file holding just one version, whatever the kind
    const vf = await read('VERSION');
    if (vf != null && /^\s*v?\d+\.\d+\.\d+\S*\s*$/.test(vf)) {
        const was = vf.trim();
        const to = kind === 'python' ? pep440(version) : version;
        if (was.replace(/^v/, '') !== to)
            put('VERSION', was, to, `${vf.startsWith('v') ? 'v' : ''}${to}${/\n$/.test(vf) ? NL(vf) : ''}`);
        declared ??= was;
    }
    if (!changes.length && !skipped.length && declared == null && !['node', 'rust', 'python'].includes(kind))
        skipped.push({ path: '(none)', reason: 'the tag is the version for this kind of project' });
    return { changes, skipped, declared };
}
