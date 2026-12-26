/**
 * The local registry of sub-workflows (composite actions), vendored into each repository under ci/lib/<id>/action.yml.
 *
 * Why copies: a repository then depends on nothing but itself, a tag always runs the sub-workflows of its own commit, and a
 * third-party action is named in ONE place, pinned by commit SHA. Each copy starts with
 *   # corral-ci-lib <id> v<version> sha256:<fingerprint of the rest>
 * so `corral ci libs`, `release doctor` and the pipeline can tell current / outdated / edited by hand, a file without the
 * header is the project's own sub-workflow and is never touched.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INSTEAD, TRANSLATED, forgesOf, giteaLib, githubLib, gitlabLib } from './ci-lib-forges.mjs';
const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'ci-lib');
export const LIB_DIR = 'ci/lib';
/** GitHub (and Gitea / Forgejo) Actions read a composite action; GitLab CI reads a file defining the hidden job `.lib-<id>`. */
export const libFile = (forgeId = 'github') => (forgeId === 'gitlab' ? 'gitlab.yml' : 'action.yml');
export const libPath = (id, forgeId = 'github') => `${LIB_DIR}/${id}/${libFile(forgeId)}`;
const fp = (text) => createHash('sha256').update(String(text).replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
const HEADER = /^# corral-ci-lib (\S+) v(\d+) sha256:([0-9a-f]+)\n/;
const metaOf = (id) => { const m = JSON.parse(readFileSync(join(DATA, id, 'meta.json'), 'utf8')); return { ...m, forges: forgesOf(m) }; };
export const libIds = () => readdirSync(DATA, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(DATA, d.name, 'meta.json'))).map((d) => d.name).sort();
export const catalog = () => libIds().map(metaOf);
export const hasLib = (id) => libIds().includes(id);
export const libMeta = (id) => (hasLib(id) ? metaOf(id) : null);
const file = (id, name) => readFileSync(join(DATA, id, name), 'utf8').replace(/\r\n/g, '\n');
/** `#@include <file>` in a sub-workflow: a script kept in its own file (shared by two forges, or two sub-workflows), written at the same indent. */
const source = (id, name) => file(id, name).replace(/^( *)#@include (\S+)$/gm, (_, pad, part) => file(id, part).replace(/\n+$/, '').split('\n').map((l) => (l ? pad + l : '')).join('\n'));
/** The text of a sub-workflow on a forge (services/ci-lib-forges.mjs); `where.host`: a GitHub Enterprise Server. */
function body(id, forgeId, where = {}) {
    if (forgeId === 'gitlab') return TRANSLATED.includes(id) ? gitlabLib(id, source(id, 'action.yml')) : source(id, 'gitlab.yml').replaceAll('"::error::', '"ERROR: ').replaceAll('npm\\.pkg\\.github\\.com|E401', 'packages/npm|npm\\.pkg\\.github\\.com|E401');
    const text = source(id, 'action.yml');
    return forgeId === 'github' ? githubLib(text, where.host) : giteaLib(id, text);
}
/** The vendored text of a registry entry, header included. */
export function renderLib(id, forgeId = 'github', where = {}) {
    const m = libMeta(id);
    if (!m)
        throw new Error(`unknown sub-workflow “${id}” (${libIds().join(', ')})`);
    if (!m.forges.includes(forgeId))
        throw new Error(`the sub-workflow “${id}” has no ${forgeId} variant (it exists for ${m.forges.join(', ')})${INSTEAD[id] ? `: it needs a service of GitHub; ci/lib/${INSTEAD[id]} does the same work here` : ''}`);
    const b = body(id, forgeId, where);
    return `# corral-ci-lib ${id} v${m.version} sha256:${fp(b)}\n${b}`;
}
/** missing | unmanaged (the project's own) | modified (header present, body edited) | outdated | current: against the registry entry `id`. */
export function inspectLib(text, id, forgeId = 'github', where = {}) {
    if (text == null)
        return { state: 'missing' };
    const t = String(text).replace(/\r\n/g, '\n');
    const m = HEADER.exec(t);
    if (!m || m[1] !== id)
        return { state: 'unmanaged' };
    if (t === renderLib(id, forgeId, where))
        return { state: 'current', version: +m[2] };
    if (fp(t.slice(m[0].length)) !== m[3])
        return { state: 'modified', version: +m[2] };
    return { state: 'outdated', version: +m[2] };
}
/** The ids of the sub-workflows a parsed contract uses ("ci/lib/<id>"), without duplicates. */
export const libsUsed = (contract) => [...new Set([contract?.steps ?? {}, ...Object.values(contract?.tracks ?? {}).map((t) => t.steps ?? {}), ...(contract?.stages ?? []).flatMap((s) => [s.steps, ...Object.values(s.lanes ?? {}).map((l) => l.steps)])].flatMap((s) => Object.values(s)).filter((s) => typeof s?.use === 'string').map((s) => s.use.replace(/^ci\/lib\//, '')))];
export const LIB_ADVICE = {
    missing: 'not in the repository',
    unmanaged: 'the project’s own sub-workflow',
    modified: 'edited by hand since Corral wrote it',
    outdated: 'an older version of the registry entry',
    current: 'matches the registry',
};
