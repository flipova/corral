/**
 * The CI contract of a project: `ci/ci.yml`.
 *
 * The pipeline (release.yml) is the same skeleton everywhere; what is specific to a project, how to install, lint, test,
 * build it: lives HERE, one entry per standard step, and is language-agnostic:
 *
 *   steps:
 *     install:   { run: npm ci }                              a command
 *     lint:      { script: ci/scripts/lint.sh, args: --strict }   a script of the repository (any language)
 *     test:      { use: ci/lib/junit-tests }                  a sub-workflow (composite action) of the local registry
 *     typecheck: { skip: "no type checker in this project" }  not applicable: and why
 *     audit:     { run: npm audit --audit-level=high, blocking: false }
 *
 * The commands are WRITTEN INTO the generated workflow (nothing runs corral in CI), and the workflow carries the fingerprint
 * of ci/ci.yml: edit the contract without regenerating and the integrity job says so.
 */
import { createHash } from 'node:crypto';
import { parseEnvironment, writeEnvironment } from './ci-environment.mjs';
import { parse } from './yaml-lite.mjs';
import { CONTRACT_FILE, CONTRACT_VERSION, CHANNELS, KIND_IDS, LEGACY_CONTRACT_VERSION, LEGACY_VERSIONS, MODES, NO_DELIVERY, STEPS, STEP_IDS, UNSAFE, scriptCommand } from './ci/steps.mjs';
import { plain, scalar, block } from './ci/yaml-text.mjs';
const yamlText = plain;
export { CONTRACT_FILE, CONTRACT_VERSION, CHANNELS, KIND_IDS, LEGACY_CONTRACT_VERSION, MODES, NO_DELIVERY, STEPS, STEP_IDS };
export const fingerprintOf = (text) => createHash('sha256').update(String(text).replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
const badPath = (p) => typeof p !== 'string' || !p || p.startsWith('/') || /(^|\/)\.\.(\/|$)/.test(p) || /[\s'"`$;&|<>\\]/.test(p);
export class ContractError extends Error {
    problems;
    constructor(problems) { super(problems.join('; ')); this.name = 'ContractError'; this.problems = problems; }
}
/** The rules of every step of a mapping (the top-level `steps`, or the steps of a track, whose messages are prefixed with `<track>.`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untrusted YAML
function checkSteps(steps, problems, where = '') {
    const at = problems.length;
    for (const [id, s] of Object.entries(steps)) { // eslint-disable-line @typescript-eslint/no-explicit-any
        if (!STEP_IDS.includes(id)) {
            problems.push(`unknown step “${id}” (${STEP_IDS.join(', ')})`);
            continue;
        }
        if (!s || typeof s !== 'object' || Array.isArray(s)) {
            problems.push(`${id}: must be a mapping (run | script | use | skip)`);
            continue;
        }
        const modes = MODES.filter((m) => s[m] !== undefined);
        if (modes.length !== 1) {
            problems.push(`${id}: exactly one of ${MODES.join(' | ')} (found ${modes.length ? modes.join(' + ') : 'none'})`);
            continue;
        }
        const mode = modes[0];
        const known = new Set([mode, 'blocking', 'env', ...(mode === 'script' ? ['args'] : []), ...(mode === 'use' ? ['with'] : []), ...(mode === 'run' || mode === 'script' ? ['fix', 'fix-first'] : []), ...(id === 'deliver' && mode !== 'skip' ? ['registry'] : [])]);
        for (const k of Object.keys(s))
            if (!known.has(k))
                problems.push(`${id}: “${k}” makes no sense with ${mode}`);
        if (typeof s[mode] !== 'string' || !String(s[mode]).trim())
            problems.push(`${id}.${mode}: a non-empty text is required${mode === 'skip' ? ' (say why the step does not apply)' : ''}`);
        if (mode === 'script' && badPath(s.script))
            problems.push(`${id}.script: a relative path inside the repository, without spaces or “..” (put arguments in "args")`);
        if (mode === 'use' && (badPath(s.use) || !/^ci\/lib\/[a-z0-9][a-z0-9-]*$/.test(String(s.use))))
            problems.push(`${id}.use: a sub-workflow of the local registry, like ci/lib/<name>`);
        if (s.args !== undefined && typeof s.args !== 'string')
            problems.push(`${id}.args: must be text`);
        if (s.registry !== undefined && !['npm', 'pypi', 'crates', 'goproxy', 'rubygems', 'nuget', 'packagist', 'maven'].includes(s.registry))
            problems.push(`${id}.registry: where the delivery publishes, read back by the release: npm, pypi, crates, goproxy, rubygems, nuget, packagist or maven`);
        if (s.fix !== undefined) {
            if (typeof s.fix !== 'string' || !s.fix.trim())
                problems.push(`${id}.fix: a non-empty command (the one that repairs what this check reports)`);
            else if (UNSAFE.test(s.fix))
                problems.push(`${id}.fix: an untrusted GitHub expression must not be pasted into a command, pass it through env`);
            if (STEPS.find((x) => x.id === id)?.stage !== 'verify')
                problems.push(`${id}.fix: only the steps of the verify stage can repair themselves`);
            if (id === 'install')
                problems.push('install.fix: there is nothing to repair before the install');
        }
        if (s['fix-first'] !== undefined && typeof s['fix-first'] !== 'boolean')
            problems.push(`${id}.fix-first: true or false`);
        if (s['fix-first'] !== undefined && s.fix === undefined)
            problems.push(`${id}.fix-first: needs a fix`);
        if (s.blocking !== undefined && typeof s.blocking !== 'boolean')
            problems.push(`${id}.blocking: true or false`);
        if (s.env !== undefined) {
            if (!s.env || typeof s.env !== 'object' || Array.isArray(s.env))
                problems.push(`${id}.env: a mapping NAME: value`);
            else
                for (const [k, v] of Object.entries(s.env))
                    if (!/^[A-Z_][A-Z0-9_]*$/.test(k) || typeof v !== 'string')
                        problems.push(`${id}.env.${k}: NAME in capitals, value as text`);
        }
        if (s.with !== undefined) {
            if (!s.with || typeof s.with !== 'object' || Array.isArray(s.with))
                problems.push(`${id}.with: a mapping name: value`);
            else
                for (const [k, v] of Object.entries(s.with))
                    if (!/^[a-zA-Z_][\w-]*$/.test(k) || !['string', 'number', 'boolean'].includes(typeof v))
                        problems.push(`${id}.with.${k}: simple names and values`);
        }
        if (id === 'deliver' && s.blocking === false)
            problems.push('deliver: a delivery that may fail silently is not a delivery, remove “blocking: false”');
        for (const field of ['run', 'args'])
            if (typeof s[field] === 'string' && UNSAFE.test(s[field]))
                problems.push(`${id}.${field}: an untrusted GitHub expression (event data, branch name, actor) must not be pasted into a command, pass it through env`);
        for (const v of Object.values(s.env ?? {}))
            if (typeof v === 'string' && /\n/.test(v))
                problems.push(`${id}.env: single-line values only`);
    }
    if (where)
        for (let i = at; i < problems.length; i++)
            problems[i] = `tracks.${where}.${problems[i]}`;
}
/** `tracks:` → name → { steps } (validated like the top-level steps), or undefined. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untrusted YAML
function parseTracks(doc, problems, v2) {
    if (doc.tracks === undefined) {
        if (v2)
            problems.push('"tracks" is required: at least one track (`tracks: { main: { steps: { deliver: … } } }`); `corral ci migrate` writes it');
        return undefined;
    }
    const t = doc.tracks;
    if (!t || typeof t !== 'object' || Array.isArray(t)) {
        problems.push('"tracks" must be a mapping name → { steps: … }');
        return undefined;
    }
    const names = Object.keys(t);
    if (names.length < (v2 ? 1 : 2) || names.length > 6)
        problems.push(v2 ? '"tracks" needs 1 to 6 tracks' : '"tracks" needs 2 to 6 tracks (one track is just `steps`)');
    const out = {};
    for (const name of names) {
        if (!/^[a-z][a-z0-9-]{0,20}$/.test(name)) {
            problems.push(`tracks.${name}: a short name in lower case (letters, digits, -)`);
            continue;
        }
        const tr = t[name];
        if (!tr || typeof tr !== 'object' || Array.isArray(tr) || !tr.steps || typeof tr.steps !== 'object' || Array.isArray(tr.steps)) {
            problems.push(`tracks.${name}: a mapping with "steps" (the steps that differ from the top-level ones)`);
            continue;
        }
        for (const k of Object.keys(tr))
            if (k !== 'steps')
                problems.push(`tracks.${name}.${k}: unknown key (steps)`);
        for (const id of Object.keys(tr.steps))
            if (STEPS.find((x) => x.id === id)?.stage === 'security' || ['docs', 'train'].includes(id))
                problems.push(`tracks.${name}.${id}: the security, docs and train steps run once for the repository, declare them in the top-level steps`);
        checkSteps(tr.steps, problems, name);
        out[name] = { steps: tr.steps };
    }
    return out;
}
/** The contract seen by one track: the top-level steps with the track's own steps on top. */
export const trackContract = (contract, name) => ({ ...contract, steps: { ...contract.steps, ...(contract.tracks?.[name]?.steps ?? {}) }, tracks: undefined });
export const trackNames = (contract) => Object.keys(contract?.tracks ?? {});
/** The contract the pipeline is generated from: a single track is the plain pipeline (no matrix), several tracks stay as they are. */
export const flatten = (contract) => (contract && trackNames(contract).length === 1 ? trackContract(contract, trackNames(contract)[0]) : contract);
/** Every track's view of the contract (one entry without tracks). */
export const legsOf = (contract) => (contract.stages && contract.stages.length > 1
    ? contract.stages.flatMap((st) => legsOf({ ...contract, stages: undefined, steps: st.steps, tracks: st.lanes }))
    : trackNames(contract).length ? trackNames(contract).map((n) => trackContract(contract, n)) : [contract]);
/** What the contract delivers, across its tracks: `skipped` when no track deploys anything (with the reasons), `declared` when one does. */
export function deliverSummary(contract) {
    if (!contract)
        return { skipped: false, declared: false, reason: null };
    const legs = legsOf(contract).map((c) => c.steps.deliver);
    const skips = legs.filter((d) => d?.skip !== undefined).map((d) => String(d.skip));
    return { skipped: legs.length > 0 && skips.length === legs.length, declared: legs.some((d) => d && d.skip === undefined), reason: skips.length === legs.length ? [...new Set(skips)].join('; ') : null };
}
/** Every set of steps a contract holds (each track, each lane): for what must be available whatever runs. */
export const legsOfAll = (contract) => [contract.steps, ...Object.values(contract.tracks ?? {}).map((x) => x.steps), ...(contract.stages ?? []).flatMap((s) => [s.steps, ...Object.values(s.lanes ?? {}).map((l) => l.steps)])];
/** The steps every track runs (merged view, for the checks that ask "is there a test step at all"): a step active in one track counts. */
export function allSteps(contract) {
    const out = {};
    for (const leg of legsOf(contract))
        for (const [id, s] of Object.entries(leg.steps))
            if (!out[id] || (out[id].skip !== undefined && s.skip === undefined))
                out[id] = s;
    return out;
}
/**
 * Version 3: `tracks` is the top level and ordered: each track runs after the previous one, with its own `steps` (deliver required),
 * and may run `parallel` lanes side by side (each lane overrides some of the track's steps). The security, docs and train steps run once for
 * the repository: they belong to the first track. The other top-level keys are those of version 2.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untrusted YAML
function parseV3(doc, text, loose = false) {
    const problems = [];
    if (doc.steps !== undefined)
        problems.push('"steps" goes inside a track in version 3: tracks: { main: { steps: … } }');
    const t = doc.tracks;
    const stages = [];
    if (!t || typeof t !== 'object' || Array.isArray(t) || !Object.keys(t).length)
        problems.push('"tracks" is required: the tracks in their order, each with its steps (tracks: { main: { steps: { …, deliver: … } } })');
    else {
        const names = Object.keys(t);
        if (names.length > 6)
            problems.push('"tracks": 6 tracks at most');
        names.forEach((name, i) => {
            if (!/^[a-z][a-z0-9-]{0,20}$/.test(name)) {
                problems.push(`tracks.${name}: a short name in lower case (letters, digits, -)`);
                return;
            }
            const tr = t[name];
            if (!tr || typeof tr !== 'object' || Array.isArray(tr) || !tr.steps || typeof tr.steps !== 'object' || Array.isArray(tr.steps)) {
                problems.push(`tracks.${name}: a mapping with "steps"`);
                return;
            }
            for (const k of Object.keys(tr))
                if (!['steps', 'parallel'].includes(k))
                    problems.push(`tracks.${name}.${k}: unknown key (steps, parallel)`);
            checkSteps(tr.steps, problems, name);
            if (i > 0)
                for (const id of Object.keys(tr.steps))
                    if (STEPS.find((x) => x.id === id)?.stage === 'security' || ['docs', 'train'].includes(id))
                        problems.push(`tracks.${name}.${id}: the security, docs and train steps run once for the repository: declare them in the first track`);
            let lanes;
            if (tr.parallel !== undefined) {
                const p = tr.parallel;
                if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).length < 2 || Object.keys(p).length > 6)
                    problems.push(`tracks.${name}.parallel: 2 to 6 lanes, name → { steps } (the steps that differ from the track's)`);
                else {
                    lanes = {};
                    for (const [lane, l] of Object.entries(p)) { // eslint-disable-line @typescript-eslint/no-explicit-any
                        if (!/^[a-z][a-z0-9-]{0,20}$/.test(lane)) {
                            problems.push(`tracks.${name}.parallel.${lane}: a short name in lower case`);
                            continue;
                        }
                        if (!l || typeof l !== 'object' || !l.steps || typeof l.steps !== 'object' || Array.isArray(l.steps)) {
                            problems.push(`tracks.${name}.parallel.${lane}: a mapping with "steps"`);
                            continue;
                        }
                        for (const id of Object.keys(l.steps))
                            if (STEPS.find((x) => x.id === id)?.stage === 'security' || ['docs', 'train'].includes(id))
                                problems.push(`tracks.${name}.parallel.${lane}.${id}: the security, docs and train steps run once, in the first track`);
                        checkSteps(l.steps, problems, `${name}.parallel.${lane}`);
                        lanes[lane] = { steps: l.steps };
                    }
                }
            }
            const legs = lanes ? Object.entries(lanes).map(([lane, l]) => [lane, { ...tr.steps, ...l.steps }]) : [[null, tr.steps]];
            for (const [lane, s] of legs)
                if (!s.deliver)
                    problems.push(`tracks.${name}${lane ? `.parallel.${lane}` : ''}: no deliver step: declare it (use: ci/lib/<name> to deploy, or skip: "<why>" to deploy nothing)`);
            stages.push({ name, steps: tr.steps, ...(lanes ? { lanes } : {}) });
        });
    }
    const { environments, environment, runtimes, dependencies, companions, gather } = parseTop(doc, problems);
    if (problems.length && !(loose && stages.length))
        throw new ContractError(problems);
    const first = stages[0];
    // steps / tracks: the first track, for the readers that look at one track (the pipeline of a single track, the security steps)
    return { version: CONTRACT_VERSION, ...(doc.kind ? { kind: doc.kind } : {}), steps: first.steps, ...(first.lanes ? { tracks: first.lanes } : {}), stages, ...(environments ? { environments } : {}), ...environment, ...(runtimes ? { runtimes } : {}), ...(gather ? { gather } : {}), ...(companions ? { companions } : {}), ...(dependencies ? { dependencies } : {}), text: String(text).replace(/\r\n/g, '\n'), fp: fingerprintOf(text), ...(problems.length ? { problems } : {}) };
}
/** The top-level keys every format shares: kind, environments, image / env / services, runtimes, dependencies. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untrusted YAML
function parseTop(doc, problems) {
    if (doc.kind !== undefined && !KIND_IDS.includes(doc.kind))
        problems.push(`"kind" must be one of ${KIND_IDS.join(', ')}`);
    let environments;
    if (doc.environments !== undefined) {
        if (!doc.environments || typeof doc.environments !== 'object' || Array.isArray(doc.environments))
            problems.push(`"environments" must be a mapping channel → environment (channels: ${CHANNELS.join(', ')})`);
        else {
            environments = {};
            for (const [ch, env] of Object.entries(doc.environments)) {
                if (!CHANNELS.includes(ch))
                    problems.push(`environments.${ch}: unknown channel (${CHANNELS.join(', ')})`);
                else if (typeof env !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,38}$/.test(env))
                    problems.push(`environments.${ch}: the name of a GitHub environment (letters, digits, - and _)`);
                else
                    environments[ch] = env;
            }
        }
    }
    const environment = parseEnvironment(doc, problems);
    let runtimes;
    if (doc.runtimes !== undefined) {
        const list = Array.isArray(doc.runtimes) ? doc.runtimes.map(String) : null;
        if (!list || !list.length || list.length > 6 || list.some((v) => !/^[0-9][0-9A-Za-z._-]{0,15}$/.test(v)))
            problems.push('"runtimes" must be a list of 1 to 6 versions of the language runtime, like [22, 24]');
        else
            runtimes = list;
    }
    let dependencies;
    if (doc.dependencies !== undefined) {
        const d = doc.dependencies;
        if (!d || typeof d !== 'object' || Array.isArray(d))
            problems.push('"dependencies" must be a mapping: { branch: <name> }');
        else {
            for (const k of Object.keys(d))
                if (k !== 'branch')
                    problems.push(`dependencies.${k}: unknown key (branch)`);
            if (typeof d.branch !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,58}$/.test(d.branch) || /\.\.|\/\/|\/$|\.lock$/.test(d.branch))
                problems.push('dependencies.branch: a valid branch name (letters, digits, . _ - /)');
            else if (['main', 'master', 'dev', 'alpha', 'beta', 'rc', 'staging', 'develop', 'release'].includes(d.branch))
                problems.push(`dependencies.branch: “${d.branch}” is the default or a channel branch: use a branch of its own (deps)`);
            else
                dependencies = { branch: d.branch };
        }
    }
    if (doc.gather !== undefined && typeof doc.gather !== 'boolean')
        problems.push('"gather" is true or false');
    let companions;
    if (doc.companions !== undefined) {
        const m = doc.companions;
        if (!m || typeof m !== 'object' || Array.isArray(m) || !Object.keys(m).length || Object.keys(m).length > 10)
            problems.push('"companions" must be a mapping of 1 to 10 workflow files → why each one is not a step of the pipeline: { backup.yml: "the nightly backup, on a schedule" }');
        else {
            for (const [file, why] of Object.entries(m)) {
                if (!/^[A-Za-z0-9][\w.-]{0,60}\.ya?ml$/.test(file) || file === 'release.yml')
                    problems.push(`companions.${file}: the name of a workflow file (backup.yml), not the pipeline itself`);
                if (typeof why !== 'string' || why.trim().length < 10 || /[\r\n]/.test(why))
                    problems.push(`companions.${file}: say on one line why it is not a step of the pipeline (10 characters at least)`);
            }
            companions = m;
        }
    }
    return { environments, environment, runtimes, dependencies, companions, gather: doc.gather === true };
}
/** A contract in version 1 or 2: no longer read, `upgradeContract` (corral ci upgrade) rewrites it in version 3. */
export class LegacyContractError extends Error {
    constructor(version) { super(`ci/ci.yml is in version ${version}, no longer supported: upgrade it to version ${CONTRACT_VERSION} (tracks) with \`corral ci upgrade\` or Upgrade in the graph of the pipeline`); this.problems = [this.message]; this.legacy = version; }
}
/** The text of a version 1 or 2 contract rewritten in version 3: the same steps, its tracks as parallel lanes of one track. */
export function upgradeContract(text) {
    const c = parseContract(text, { legacy: true });
    if (c.version === CONTRACT_VERSION) return String(text);
    return writeContract(c.steps, { ...keepTop(c), tracks: c.tracks, stages: undefined, version: CONTRACT_VERSION });
}
/** `loose`: a contract with problems is given back with them (`problems`) as long as its tracks can be read, to show it; never to generate from it. */
export function parseContract(text, { legacy = false, loose = false } = {}) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untrusted YAML: every field is checked below
    let doc;
    try {
        doc = parse(text);
    }
    catch (e) {
        throw new ContractError([`${CONTRACT_FILE} is not valid YAML (${e instanceof Error ? e.message : String(e)})`]);
    }
    const problems = [];
    if (!doc || typeof doc !== 'object' || Array.isArray(doc))
        throw new ContractError([`${CONTRACT_FILE} must be a mapping with "version" and "steps"`]);
    if (doc.version === CONTRACT_VERSION)
        return parseV3(doc, text, loose);
    if (!legacy && LEGACY_VERSIONS.includes(doc.version))
        throw new LegacyContractError(doc.version);
    if (!LEGACY_VERSIONS.includes(doc.version))
        problems.push(`"version" must be ${CONTRACT_VERSION} (${LEGACY_VERSIONS.join(' and ')} are still read: \`corral upgrade\` rewrites them)`);
    const v2 = doc.version === 2;
    const steps = doc.steps; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!steps || typeof steps !== 'object' || Array.isArray(steps))
        problems.push('"steps" is required: a mapping of step name → how to run it');
    else {
        checkSteps(steps, problems);
    }
    const { environments, environment, runtimes, dependencies, companions, gather } = parseTop(doc, problems);
    const tracks = parseTracks(doc, problems, v2);
    // version 2: every track says what it delivers (a sub-workflow, a command, or skip: a clean no-op), nothing is left to a default
    if (v2 && tracks && steps && typeof steps === 'object')
        for (const name of Object.keys(tracks))
            if (!tracks[name].steps.deliver && !steps.deliver)
                problems.push(`tracks.${name}: no deliver step: declare it (use: ci/lib/<name> to deploy, or skip: "<why>" to deploy nothing)`);
    if (problems.length)
        throw new ContractError(problems);
    return { version: v2 ? 2 : LEGACY_CONTRACT_VERSION, ...(doc.kind ? { kind: doc.kind } : {}), steps, ...(environments ? { environments } : {}), ...environment, ...(runtimes ? { runtimes } : {}), ...(gather ? { gather } : {}), ...(companions ? { companions } : {}), ...(dependencies ? { dependencies } : {}), ...(tracks ? { tracks } : {}), text: String(text).replace(/\r\n/g, '\n'), fp: fingerprintOf(text) };
}
// --- writing the file ---------------------------------------------------------
/** Stable, readable text for a contract object { steps: { id: {mode: …} } }. */
/** The top-level keys a step editor does not own: kept as they are when it rewrites the file. */
export const keepTop = (contract) => ({ image: contract?.image, env: contract?.env, services: contract?.services, environments: contract?.environments, runtimes: contract?.runtimes, gather: contract?.gather, dependencies: contract?.dependencies, companions: contract?.companions, tracks: contract?.tracks, kind: contract?.kind, stages: contract?.stages });
/**
 * Version 2 needs tracks and a delivery per track: without tracks, one track `main`; a single track takes the top-level `deliver`;
 * a track that delivers nothing says so (skip). What a project already declares is never changed.
 */
export function tracksV2(steps, tracks) {
    const top = { ...steps };
    const tr = Object.fromEntries(Object.entries(tracks && Object.keys(tracks).length ? tracks : { main: { steps: {} } }).map(([n, t]) => [n, { steps: { ...t.steps } }]));
    const names = Object.keys(tr);
    if (names.length === 1 && top.deliver) {
        tr[names[0]].steps.deliver ??= top.deliver;
        delete top.deliver;
    }
    for (const n of names)
        if (!top.deliver && !tr[n].steps.deliver)
            tr[n].steps.deliver = { skip: NO_DELIVERY };
    return { steps: top, tracks: tr };
}
/**
 * The tracks of version 3 from what an editor or an older format gives: `stages` as they are (the steps given replace the first
 * track's, for the editors that only edit steps), or one track `main` from the steps, its lanes running in parallel. A delivery is
 * written in every track and lane (skip: deploys nothing).
 */
export function stagesV3(steps, tracks, stages) {
    if (stages?.length) {
        const out = stages.map((s, i) => ({ name: s.name, steps: { ...(i === 0 && Object.keys(steps).length ? steps : s.steps) }, ...(s.lanes && Object.keys(s.lanes).length ? { lanes: s.lanes } : {}) }));
        for (const s of out)
            if (!s.steps.deliver && !(s.lanes && Object.values(s.lanes).every((l) => l.steps.deliver)))
                s.steps.deliver = { skip: NO_DELIVERY };
        return out;
    }
    const v2 = tracksV2(steps, tracks);
    const names = Object.keys(v2.tracks);
    if (names.length === 1)
        return [{ name: names[0], steps: { ...v2.steps, ...v2.tracks[names[0]].steps } }];
    return [{ name: 'main', steps: v2.steps, lanes: v2.tracks }];
}
export function writeContract(steps0, { header = true, environments, runtimes, gather, dependencies, companions, image, env, services, tracks: tracks0, kind, stages: stages0, version = CONTRACT_VERSION } = {}) {
    const out = [];
    const v3 = version === CONTRACT_VERSION;
    const { steps, tracks } = version === 2 ? tracksV2(steps0, tracks0) : { steps: steps0, tracks: tracks0 };
    if (header)
        out.push('# CI contract: how THIS project does each standard step. The workflow (.github/workflows/release.yml) is generated from it:', `# after editing, run \`corral ci sync\`. One of run | script | use | skip per step${v3 ? '; the tracks run one after the other, the lanes of a track side by side' : ''}. See \`corral help ci\`.`);
    out.push(`version: ${version}`);
    if (kind)
        out.push(`kind: ${kind}`);
    if (environments && Object.keys(environments).length) {
        out.push('environments:');
        for (const ch of CHANNELS)
            if (environments[ch] !== undefined)
                out.push(`  ${ch}: ${scalar(environments[ch])}`);
    }
    out.push(...writeEnvironment({ image: typeof image === 'string' ? { verify: image } : image, env, services }));
    if (runtimes?.length)
        out.push(`runtimes: [${runtimes.join(', ')}]`);
    if (gather)
        out.push('gather: true');
    if (dependencies?.branch)
        out.push('dependencies:', `  branch: ${scalar(dependencies.branch)}`);
    if (companions && Object.keys(companions).length)
        out.push('companions:', ...Object.entries(companions).map(([file, why]) => `  ${file}: ${scalar(why)}`));
    if (v3) {
        out.push('tracks:');
        for (const s of stagesV3(steps0, tracks0, stages0)) {
            const b3 = writeSteps(s.steps, '      ');
            out.push(`  ${s.name}:`, ...(b3.length ? ['    steps:', ...b3] : ['    steps: {}']));
            if (s.lanes && Object.keys(s.lanes).length) {
                out.push('    parallel:');
                for (const [lane, l] of Object.entries(s.lanes)) {
                    const lb = writeSteps(l.steps, '          ');
                    out.push(`      ${lane}:`, ...(lb.length ? ['        steps:', ...lb] : ['        steps: {}']));
                }
            }
        }
        return `${out.join('\n')}\n`;
    }
    const body = writeSteps(steps, '  ');
    out.push(...(body.length ? ['steps:', ...body] : ['steps: {}']));
    if (tracks && Object.keys(tracks).length) {
        out.push('tracks:');
        for (const [name, tr] of Object.entries(tracks)) {
            const s = writeSteps(tr.steps, '      ');
            out.push(`  ${name}:`, ...(s.length ? ['    steps:', ...s] : ['    steps: {}']));
        }
    }
    return `${out.join('\n')}\n`;
}
function writeSteps(steps, pad) {
    const out = [];
    for (const { id } of STEPS) {
        const s = steps[id];
        if (!s)
            continue;
        out.push(`${pad}${id}:`);
        const mode = MODES.find((m) => s[m] !== undefined) ?? 'run';
        out.push(`${pad}  ${mode}: ${scalar(s[mode])}`);
        if (s.args !== undefined)
            out.push(`${pad}  args: ${scalar(s.args)}`);
        if (s.fix !== undefined)
            out.push(`${pad}  fix: ${scalar(s.fix)}`);
        if (s['fix-first'] !== undefined)
            out.push(`${pad}  fix-first: ${s['fix-first']}`);
        if (s.blocking !== undefined)
            out.push(`${pad}  blocking: ${s.blocking}`);
        if (s.registry !== undefined)
            out.push(`${pad}  registry: ${s.registry}`);
        for (const key of ['with', 'env']) {
            const map = s[key];
            if (!map)
                continue;
            out.push(`${pad}  ${key}:`);
            for (const [k, v] of Object.entries(map))
                out.push(`${pad}    ${k}: ${scalar(v)}`);
        }
    }
    return out;
}
/**
 * The contract's grammar, built from the very data the parser uses (STEPS, MODES, the rules above): what `corral ci schema` and the
 * console show, so the documentation of the allowed keys cannot drift from what is accepted.
 */
export function contractSchema() {
    const mode = (key, what, value, extra) => ({ key, what, value, extra });
    return {
        file: CONTRACT_FILE,
        version: CONTRACT_VERSION,
        top: [
            { key: 'version', required: true, value: `the number ${CONTRACT_VERSION}`, what: 'Version of the contract format.' },
            { key: 'environments', value: `mapping channel → GitHub environment (channels: ${CHANNELS.join(', ')})`, what: 'Which GitHub environment the `deliver` job runs in, by release channel (default: production for every tag). With `alpha: staging`, `beta: staging`, `rc: staging`, `latest: production`, a prerelease tag delivers with the secrets and variables of the staging environment and a stable tag with those of production. A channel left out takes the `latest` one.' },
            { key: 'image', value: 'a container image (verify job), or { verify, deliver }', what: 'Runs the job INSIDE this image (GitHub: `container:`, GitLab: `image:`), so any language or toolchain works with nothing installed by the pipeline: JDK, .NET, Ruby, PHP, Elixir, Dart, Swift, C/C++… The image needs a shell and git (or `actions/checkout` falls back to an archive download). `image: maven:3.9-eclipse-temurin-21` is the verify job; `{ verify: …, deliver: … }` sets both. The security and docs jobs stay on the runner. Default: the runner itself.' },
            { key: 'env', value: 'mapping NAME: value', what: 'Variables of the verify and deliver jobs (a step\u2019s own `env` adds to them). Single-line values; secrets as `${{ secrets.NAME }}` on GitHub.' },
            { key: 'services', value: 'mapping name → { image, env?, ports? }', what: 'Service containers next to the verify job (a database, a queue, a mock server…), reachable by their name. Up to 5.' },
            { key: 'gather', value: 'true or false', what: 'With a few runners of your own: the integrity, the checks and the security steps follow one another in one job, on the same machine, instead of one job each going back to the queue. The summary has its job on a tag only. GitHub; default: false.' },
            { key: 'runtimes', value: 'list of 1 to 6 runtime versions, like [22, 24]', what: 'The versions of the language runtime the verify job runs on (one job per version). Default: the model’s own matrix. Set it to what your dependencies really support, for example the versions of the `engines` field.' },
            { key: 'dependencies', value: 'mapping { branch: <name> }', what: 'An intermediary branch for dependency updates (Dependabot). Its pull requests go to that branch instead of the default one, where the verify job is ADVISORY (a failure does not block them), so an update is never stuck on its own incompatibility. A pull request from that branch to the default branch then runs the whole blocking pipeline, repair-by-`fix` included: and is where an incompatibility is corrected before it can reach production. `corral work deps` keeps the branch and that pull request in order.' },
            { key: 'companions', value: 'mapping workflow file → why (1 to 10)', what: 'The workflows of .github/workflows that live beside the pipeline because no step can do their work: on a schedule, on demand, on every branch. Each one is a file of yours, never generated; the conformity keeps the ones named here, says when one is missing, and refuses any other.' },
            { key: 'tracks', required: true, value: 'ordered mapping track name → { steps, parallel? } (1 to 6 tracks)', what: 'The pipeline in its order: each track runs after the previous one (its own verify and deliver jobs), with its `steps`, one entry per step, a step left out is not run, and its `deliver` (required: a sub-workflow, a command, or skip, which deploys nothing). One track is the plain pipeline. The security, docs and train steps run once for the repository: they go in the first track.' },
            { key: 'tracks.<name>.parallel', value: 'mapping lane → { steps } (2 to 6 lanes)', what: 'Lanes that run side by side inside one track (a Docker image and a static site, say): each lane lists only the steps that differ from the track\u2019s; its jobs become a matrix over the lanes.' },
        ],
        steps: STEPS.map((x) => ({ id: x.id, stage: x.stage, label: x.label, blocking: x.blocking })),
        modes: [
            mode('run', 'a shell command written as is into the workflow', 'text', []),
            mode('script', 'a script of the repository (the interpreter is chosen from its extension: .sh .bash .mjs .js .cjs .py .rb .ps1 .pl)', 'relative path, no spaces, no “..”', ['args']),
            mode('use', 'a sub-workflow of the local registry (corral ci libs)', 'ci/lib/<name>', ['with']),
            mode('skip', 'the step does not apply, and why', 'text (the reason is required)', []),
        ],
        keys: [
            { key: 'run | script | use | skip', required: true, value: 'text', what: 'Exactly one of them per step.' },
            { key: 'args', value: 'text', what: 'Arguments of a `script` (only with script).' },
            { key: 'with', value: 'mapping name: value (text, number or boolean)', what: 'Inputs of a `use` sub-workflow (only with use).' },
            { key: 'env', value: 'mapping NAME: value', what: 'Environment of the step; NAME in capitals, single-line text values.' },
            { key: 'fix', value: 'text', what: 'The command that repairs what this step reports (a formatter, `eslint --fix`, a code generator). Only with run or script, only on verify steps. By default the check runs first; if it fails, the fix runs, then the check runs AGAIN, the step passes only if that second check passes, and it warns that the repair exists in the runner only (apply it in your branch: `corral code fix`).' },
            { key: 'fix-first', value: 'true | false', what: 'Run the fix BEFORE the check (then the check is the proof). For deterministic repairs where the result, not the failure, is what matters.' },
            { key: 'registry', value: 'npm | pypi | crates | goproxy | rubygems | nuget | packagist | maven', what: 'deliver only, with run or script: the registry the command publishes to, so the release reads the version back there. A delivery sub-workflow says it itself (npm-publish → npm).' },
            { key: 'blocking', value: 'true | false', what: `A failing step stops the pipeline (default true; false for ${STEPS.filter((x) => !x.blocking).map((x) => x.id).join(', ')}).` },
        ],
        rules: [
            'A step name must be one of the steps above; any other key is refused. `access`, `workflows`, `db`, `codegen`, `codeql`, `deps`, `vulns`, `deliver`, `docs` and `train` are optional: they are never proposed, and exist only when declared (corral ci add <name>).',
            '`deliver` replaces the model’s publication (npm publish --provenance --access public): use it for a private package, another registry or a deployment. It works on every forge. `deliver: { skip: "not published (documentation site)" }` declares that the project is not published to any registry (npm, PyPI, crates…): the job publishes nothing, the release does not look for the package on a registry, and the tag and the GitHub release are the delivery.',
            'Untrusted GitHub expressions (event data, branch name, actor, inputs) are refused in run and args: pass them through env.',
            'The commands are written into .github/workflows/release.yml (or .gitlab-ci.yml); after editing, run corral ci sync, otherwise the pipeline’s integrity check and `corral release doctor` report the difference.',
        ],
        example: writeContract({ install: { run: 'npm ci' }, lint: { script: 'ci/scripts/lint.sh', args: '--strict' }, typecheck: { skip: 'no type checker in this project' }, audit: { run: 'npm audit --audit-level=high', blocking: false }, sast: { use: 'ci/lib/semgrep' } }, { header: false }),
    };
}
// --- one step as text ("lint=npm run lint", "typecheck=skip:why", "build=script:ci/scripts/b.sh --prod", "scan=use:ci/lib/x") ---
export function parseStepSpec(text) {
    const t = String(text ?? '').trim();
    if (!t)
        return null;
    let m = /^skip(?::\s*(.*))?$/i.exec(t);
    if (m)
        return { skip: (m[1] ?? '').trim() || 'not applicable to this project' };
    m = /^script:\s*(\S+)(?:\s+(.*))?$/.exec(t);
    if (m)
        return { script: m[1], ...(m[2]?.trim() ? { args: m[2].trim() } : {}) };
    m = /^use:\s*(\S+)$/.exec(t);
    if (m)
        return { use: m[1] };
    return { run: t.replace(/^run:\s*/, '') };
}
const withFix = (s, text) => (s?.fix !== undefined ? `${text}  ⟲ fix${s['fix-first'] ? ' first' : ''}: ${s.fix}` : text);
export const describeStep = (s) => (!s ? '-' : withFix(s, s.run !== undefined ? s.run : s.script !== undefined ? `script ${s.script}${s.args ? ` ${s.args}` : ''}` : s.use !== undefined ? `sub-workflow ${s.use}` : `skipped: ${s.skip}`));
/** What `init` proposes: the ecosystem registry's command for each step, else a documented skip. `commandFor(task)` → { cmd } | null. */
const FORMATTER = /\bfmt\b|\bformat\b|format:write|\bblack\b|gofmt|prettier|ruff format|dotnet format/;
/**
 * The stack proposes one fix command for lint AND format (`npm run lint -- --fix ; npm run format`). Each step repairs
 * only what it checks: the format step runs the formatter part, the lint step the rest. (One failing part must not hide the other.)
 */
export function repairFor(id, cmd) {
    if (!cmd)
        return null;
    const parts = String(cmd).split(/\s;\s/).map((p) => p.trim()).filter(Boolean);
    const mine = parts.filter((p) => (id === 'format') === FORMATTER.test(p) && !(id === 'lint' && /^npm run format/.test(p)));
    return mine.length ? mine.join(' && ') : null;
}
export function proposeContract(commandFor) {
    const steps = {};
    for (const { id, task, blocking, proposeUse, optional } of STEPS) {
        if (optional)
            continue;
        if (!task) {
            steps[id] = proposeUse ? { use: proposeUse } : { skip: 'not requested (corral ci add <name> turns it on)' };
            continue;
        }
        const found = commandFor(task);
        // npm: the registry's install keeps package-lock.json in step with package.json (npm install, then npm ci), and `corral ci update` refreshes it
        if (id === 'install' && /^npm (?:ci|install)$/.test(found?.cmd ?? '')) {
            steps[id] = { use: 'ci/lib/node-install' };
            continue;
        }
        // the stack's own automatic fix (linter --fix, formatter); for an npm audit, the compatible updates (`npm audit fix`, never --force)
        const repair = id === 'lint' || id === 'format' ? repairFor(id, commandFor('fix')?.cmd) : id === 'audit' && /^npm audit\b/.test(found?.cmd ?? '') ? 'npm audit fix' : null;
        steps[id] = found?.cmd ? { run: found.cmd, ...(repair ? { fix: repair } : {}), ...(blocking ? {} : { blocking: false }) } : { skip: `no ${id} command for this project` };
    }
    return steps;
}
// --- rendering (GitHub Actions) -----------------------------------------------
/** One step as the lines of a workflow job (6 spaces of indent), or [] when it is skipped / not declared. */
export function renderStep(id, s) {
    if (!s || s.skip !== undefined)
        return s?.skip !== undefined ? [`      # ${id}: skipped: ${String(s.skip).replace(/\s+/g, ' ')}`] : [];
    const lines = [`      - name: ${id}`];
    if (s.blocking === false)
        lines.push('        continue-on-error: true');
    // a step that repairs itself opens the pull request of its repair with the token of the job
    const env = { ...(s.fix !== undefined && s.use === undefined ? { GH_TOKEN: '${{ github.token }}' } : {}), ...(s.env || {}) };
    if (Object.keys(env).length) {
        lines.push('        env:');
        for (const [k, v] of Object.entries(env))
            lines.push(`          ${k}: ${k === 'GH_TOKEN' && v === '${{ github.token }}' ? v : yamlText(v)}`);
    }
    if (s.use !== undefined) {
        lines.push(`        uses: ./${s.use}`);
        if (s.with && Object.keys(s.with).length) {
            lines.push('        with:');
            for (const [k, v] of Object.entries(s.with))
                lines.push(`          ${k}: ${scalar(v)}`);
        }
    }
    else if (s.script !== undefined) {
        const cmd = scriptCommand(s);
        lines.push(...block('        ', 'run', withRepair(id, s, cmd)));
    }
    else
        lines.push(...block('        ', 'run', withRepair(id, s, s.run ?? '')));
    return lines;
}
/**
 * A step that can repair itself: check; if it fails, fix, then check AGAIN (the second check is the proof). With fix-first the fix
 * comes first. The check and the fix are written to files by quoted here-documents, so each keeps its own `set -e` semantics.
 * A repair that passes the second check is applied for real, not only in the runner: the files the fix changed (and only them)
 * are committed on the branch corral/fix/<branch> and a pull request into the branch is opened (or updated), so the change lands
 * in package.json, the lock file, the sources... Not on a tag, a pull request from a fork or a Dependabot run (a read-only token):
 * there the log says to apply it by hand. CORRAL_APPLY_FIXES=false (a variable of the repository) keeps the old behaviour.
 */
/** The same on GitLab: pushed with CORRAL_PUSH_TOKEN (the token of a job cannot push), the merge request opened by the push itself. */
const GITLAB_APPLY = (id) => [
    `id=${id}; corral_d=$1`,
    'manual() { echo "WARNING: $id repaired in the runner only ($1): apply it in your branch (corral code fix) and commit"; exit 0; }',
    '[ -n "${GITLAB_CI:-}" ] || manual "not on GitLab CI"',
    '[ "${CORRAL_APPLY_FIXES:-true}" != "false" ] || manual "CORRAL_APPLY_FIXES=false"',
    'git status --porcelain --untracked-files=all | sort > "$corral_d/after"',
    'files=$(comm -13 "$corral_d/before" "$corral_d/after" | cut -c4- | sed \'s/^"//;s/"$//\' | sed \'s/.* -> //\' | sort -u)',
    '[ -n "$files" ] || exit 0',
    'if [ -n "${CI_MERGE_REQUEST_IID:-}" ]; then',
    '  base="$CI_MERGE_REQUEST_SOURCE_BRANCH_NAME"; [ "$CI_MERGE_REQUEST_SOURCE_PROJECT_ID" = "$CI_PROJECT_ID" ] || manual "merge request from a fork"',
    'elif [ -n "${CI_COMMIT_BRANCH:-}" ]; then base="$CI_COMMIT_BRANCH"; else manual "on a tag"; fi',
    'case "$base" in corral/fix/*) manual "already a branch of repairs" ;; esac',
    '[ -n "${CORRAL_PUSH_TOKEN:-}" ] || manual "CORRAL_PUSH_TOKEN is not set: a project access token with write_repository lets the pipeline propose its repairs"',
    'branch="corral/fix/$base"',
    'git config user.name "Corral pipeline"',
    'git config user.email "release@corral.invalid"',
    'printf \'%s\\n\' "$files" | while IFS= read -r f; do git add -A -- "$f"; done',
    'git diff --cached --quiet && exit 0',
    'git commit -q -m "fix($id): applied by the pipeline" -m "The step $id failed on $CI_COMMIT_SHORT_SHA; its fix (ci/ci.yml) repaired it and the check passed again. Files: $(printf \'%s \' $files)"',
    'if git push -q -f -o merge_request.create -o "merge_request.target=$base" -o "merge_request.title=fix: repairs of the pipeline on $base" "$CI_SERVER_PROTOCOL://oauth2:$CORRAL_PUSH_TOKEN@$CI_SERVER_HOST:$CI_SERVER_PORT/$CI_PROJECT_PATH.git" "HEAD:refs/heads/$branch" 2>"$corral_d/push.err"; then',
    '  echo "$id repaired: merge request from $branch into $base ($CI_PROJECT_URL/-/merge_requests?source_branch=$branch)"',
    'else echo "WARNING: $id repaired, but the branch $branch could not be pushed: CORRAL_PUSH_TOKEN needs write_repository"; fi',
];
export function repairScript(id, check, fix, first, forge = 'github') {
    const d = `CORRAL_${id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
    const runFix = ['git status --porcelain --untracked-files=all | sort > "$corral_d/before"', 'bash -e "$corral_d/fix.sh"', 'git --no-pager diff --stat || true'];
    return [
        'corral_d=$(mktemp -d)',
        `cat > "$corral_d/check.sh" <<'${d}_CHECK'`, ...check.replace(/\n+$/, '').split('\n'), `${d}_CHECK`,
        `cat > "$corral_d/fix.sh" <<'${d}_FIX'`, ...fix.replace(/\n+$/, '').split('\n'), `${d}_FIX`,
        `cat > "$corral_d/apply.sh" <<'${d}_APPLY'`,
        ...(forge === 'gitlab' ? GITLAB_APPLY(id) : [
        `id=${id}; corral_d=$1`,
        'manual() { echo "::warning title=$id::repaired in the runner only ($1): apply it in your branch (corral code fix) and commit"; exit 0; }',
        '[ -n "${GITHUB_ACTIONS:-}" ] || manual "not on GitHub Actions"',
        '[ "${CORRAL_APPLY_FIXES:-true}" != "false" ] || manual "CORRAL_APPLY_FIXES=false"',
        'git status --porcelain --untracked-files=all | sort > "$corral_d/after"',
        'files=$(comm -13 "$corral_d/before" "$corral_d/after" | cut -c4- | sed \'s/^"//;s/"$//\' | sed \'s/.* -> //\' | sort -u)',
        '[ -n "$files" ] || exit 0',
        'case "$GITHUB_EVENT_NAME" in',
        '  pull_request) base="$GITHUB_HEAD_REF"; [ "$(jq -r .pull_request.head.repo.full_name "$GITHUB_EVENT_PATH")" = "$GITHUB_REPOSITORY" ] || manual "pull request from a fork" ;;',
        '  push|workflow_dispatch|schedule) case "$GITHUB_REF" in refs/heads/*) base="$GITHUB_REF_NAME" ;; *) manual "on a tag" ;; esac ;;',
        '  *) manual "event $GITHUB_EVENT_NAME" ;;',
        'esac',
        'case "$GITHUB_ACTOR" in dependabot*) manual "Dependabot run" ;; esac',
        'case "$base" in corral/fix/*) manual "already a branch of repairs" ;; esac',
        'branch="corral/fix/$base"',
        'git config user.name "github-actions[bot]"',
        'git config user.email "41898282+github-actions[bot]@users.noreply.github.com"',
        'printf \'%s\\n\' "$files" | while IFS= read -r f; do git add -A -- "$f"; done',
        'git diff --cached --quiet && exit 0',
        'git commit -q -m "fix($id): applied by the pipeline" -m "The step $id failed on ${GITHUB_SHA::7}; its fix (ci/ci.yml) repaired it and the check passed again. Files: $(printf \'%s \' $files)"',
        'if ! git push -q -f origin "HEAD:refs/heads/$branch" 2>"$corral_d/push.err"; then echo "::warning title=$id::repaired, but the branch $branch could not be pushed ($(head -n1 "$corral_d/push.err")): give the job contents: write, or apply it by hand"; exit 0; fi',
        'url="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/compare/$base...$branch"',
        'if [ -n "${GH_TOKEN:-}" ] && gh pr view "$branch" --json url -q .url >/dev/null 2>&1; then',
        '  echo "::notice title=$id::repair added to the pull request $(gh pr view "$branch" --json url -q .url)"',
        'elif [ -n "${GH_TOKEN:-}" ] && pr=$(gh pr create --base "$base" --head "$branch" --title "fix: repairs of the pipeline on $base" --body "The pipeline repaired what its checks found (format, lint, audit...) with the fix of each step in ci/ci.yml; each commit says which step and which files. Review and merge to apply them to $base." 2>"$corral_d/pr.err"); then',
        '  echo "::notice title=$id::repair proposed: $pr"',
        'else',
        '  echo "::warning title=$id::repaired and pushed to $branch; open the pull request: $url ($(head -n1 "$corral_d/pr.err" 2>/dev/null))"',
        'fi',
        'echo "- **$id** repaired: \\`$branch\\` ([compare]($url))" >> "$GITHUB_STEP_SUMMARY"',
        ]),
        `${d}_APPLY`,
        ...(first
            ? [...runFix, 'bash -e "$corral_d/check.sh"', 'bash "$corral_d/apply.sh" "$corral_d" || true']
            : [
                'if ! bash -e "$corral_d/check.sh"; then',
                `  echo "${forge === 'gitlab' ? `WARNING: ${id}: ` : `::warning title=${id}::`}the check failed: applying the fix, then checking again"`,
                ...runFix.map((l) => '  ' + l),
                '  bash -e "$corral_d/check.sh"',
                '  bash "$corral_d/apply.sh" "$corral_d" || true',
                'fi',
            ]),
    ].join('\n');
}
const withRepair = (id, s, base) => (s.fix !== undefined ? repairScript(id, base, s.fix, s['fix-first'] === true) : base);
const active = (contract, id) => Boolean(contract.steps[id]) && contract.steps[id].skip === undefined;
/** True when the contract runs at least one security step (then the pipeline has a security job). */
export const hasDocs = (contract) => active(contract, 'docs');
export const hasTrain = (contract) => active(contract, 'train');
export const renderTrainStep = (contract) => [...(active(contract, 'access') ? renderStep('access', contract.steps.access) : []), ...renderStep('train', contract.steps.train)].join('\n');
/** The hours of the training job: `hours` of its sub-workflow, six by default (the most the machines of GitHub give). */
export const trainHours = (contract) => Math.min(120, Math.max(1, Math.ceil(Number(contract.steps.train?.with?.hours) || 6)));
/** The docs job installs the site's dependencies on its own runner: when the contract declares `access`, it authenticates first, as the verify job does. */
export const renderDocsStep = (contract) => [...(active(contract, 'access') ? renderStep('access', contract.steps.access) : []), ...renderStep('docs', contract.steps.docs)].join('\n');
export const hasSecurity = (contract) => STEPS.some((s) => s.stage === 'security' && active(contract, s.id));
export function renderSecuritySteps(contract) {
    return STEPS.filter((s) => s.stage === 'security').flatMap((s) => renderStep(s.id, contract.steps[s.id])).join('\n');
}
/** The steps renderInstall writes (the setup of every job that builds): never written a second time among the checks. */
const SETUP_STEPS = ['access', 'install', 'update'];
/** The steps of the verify job (all but the setup), as workflow text. */
export function renderVerifySteps(contract) {
    const lines = [];
    for (const { id, stage } of STEPS)
        if (!SETUP_STEPS.includes(id) && stage === 'verify')
            lines.push(...renderStep(id, contract.steps[id]));
    if (!lines.some((l) => l.startsWith('      - name:')))
        lines.push('      - name: nothing declared', '        run: \'echo "::warning::ci/ci.yml declares no check: nothing proves this code fit to ship"\'');
    return lines.join('\n');
}
/** The delivery declared by the contract (`deliver:`), as workflow text, '' when the model's own delivery applies. */
/**
 * The GitHub environment of the `deliver` job. Without `environments:` it is `production` (as before). With it, each channel maps to an
 * environment and the job picks it from the tag, alpha/beta/rc → staging, stable → production, say, so the secrets and variables
 * of THAT environment (corral vault publish github --env staging) are the ones the delivery sees. A channel left out takes the `latest` one.
 */
export function deliverEnvironment(contract) {
    const map = contract?.environments;
    if (!map || !Object.keys(map).length)
        return { value: 'production', expression: null, names: ['production'] };
    const fallback = map.latest ?? 'production';
    const parts = [];
    for (const ch of CHANNELS.filter((x) => x !== 'latest')) {
        const env = map[ch] ?? fallback;
        if (env !== fallback)
            parts.push(`contains(github.ref_name, '-${ch}') && '${env}'`);
    }
    const expression = parts.length ? `${parts.join(' || ')} || '${fallback}'` : null;
    return { value: expression ? `\${{ ${expression} }}` : fallback, expression, names: [...new Set([...CHANNELS.map((ch) => map[ch] ?? fallback)])] };
}
export const renderDeliver = (contract) => (active(contract, 'deliver') ? renderStep('deliver', contract.steps.deliver).join('\n') : '');
export const renderInstall = (contract) => [...(active(contract, 'access') ? renderStep('access', contract.steps.access) : []), ...renderStep('install', contract.steps.install), ...(active(contract, 'update') ? renderStep('update', contract.steps.update) : [])].join('\n');
export const renderBuild = (contract) => renderStep('build', contract.steps.build).join('\n');
// --- rendering (GitLab CI) ----------------------------------------------------------------
const libName = (use) => String(use).replace(/^ci\/lib\//, '');
/** What a contract may read of the run, as GitLab says it. */
const GL_CONTEXT = { 'github.token': 'CI_JOB_TOKEN', 'github.ref_name': 'CI_COMMIT_REF_NAME', 'github.sha': 'CI_COMMIT_SHA', 'github.repository': 'CI_PROJECT_PATH', 'github.repository_owner': 'CI_PROJECT_NAMESPACE', 'github.event.repository.name': 'CI_PROJECT_NAME', 'github.actor': 'GITLAB_USER_LOGIN', 'github.run_id': 'CI_PIPELINE_ID', 'github.run_number': 'CI_PIPELINE_IID', 'github.server_url': 'CI_SERVER_URL', 'github.workspace': 'CI_PROJECT_DIR' };
/** `${{ secrets.X }}`, `${{ vars.X || 'text' }}`, `${{ github.sha }}`: secrets and variables are both CI/CD variables on GitLab. */
export const glExpr = (text) => String(text).replace(/\$\{\{\s*(.*?)\s*\}\}/g, (all, e) => {
    const [first, ...rest] = e.split('||').map((x) => x.trim());
    const name = (x) => /^(?:secrets|vars|env)\.([A-Za-z_]\w*)$/.exec(x)?.[1] ?? GL_CONTEXT[x];
    const v = name(first);
    const other = rest.map((x) => (/^'[^']*'$/.test(x) ? x.slice(1, -1) : name(x) ? `$${name(x)}` : null));
    if (!v || other.includes(null) || other.length > 1)
        throw new Error(`ci/ci.yml: ${all} has no equivalent on GitLab: use a CI/CD variable (\${{ vars.NAME }}) or a command`);
    return other.length ? `\${${v}:-${other[0]}}` : `\${${v}}`;
});
const inputVars = (withMap = {}) => Object.entries(withMap).map(([k, v]) => `    INPUT_${k.toUpperCase().replace(/-/g, '_')}: ${scalar(typeof v === 'string' ? glExpr(v) : v)}`);
/** The inputs of the sub-workflow before, in the same job, are not the ones of this one. */
const FRESH = "unset $(set | sed -n 's/^\\(INPUT_[A-Z0-9_]*\\)=.*/\\1/p')";
/**
 * One step as items of a GitLab `script:` list (4 spaces). A sub-workflow (`use`) contributes the script of its hidden job
 * `.lib-<name>` through !reference: its image and variables belong to the job, so a verify-stage `use` runs in the verify image.
 */
export function renderStepGitlab(id, s) {
    if (!s)
        return [];
    if (s.skip !== undefined)
        return [`    # ${id}: skipped: ${String(s.skip).replace(/\s+/g, ' ')}`];
    // the inputs of a sub-workflow reach its script as INPUT_<NAME> (the same shell runs every line of a job's script)
    if (s.use !== undefined) {
        const vars = [...Object.entries(s.with ?? {}).map(([k, v]) => `export INPUT_${k.toUpperCase().replace(/-/g, '_')}=${JSON.stringify(glExpr(v))}`), ...Object.entries(s.env ?? {}).map(([k, v]) => `export ${k}=${JSON.stringify(glExpr(v))}`)];
        return ['    - |', `      ${FRESH}`, ...vars.map((l) => `      ${l}`), `    - !reference [.lib-${libName(s.use)}, script]`];
    }
    let cmd;
    if (s.script !== undefined) {
        cmd = scriptCommand(s);
    }
    else
        cmd = s.run ?? '';
    const exports = Object.entries(s.env ?? {}).map(([k, v]) => `export ${k}=${JSON.stringify(glExpr(v))}`);
    const body = [...exports, ...(s.fix !== undefined ? repairScript(id, cmd, s.fix, s['fix-first'] === true, 'gitlab') : glExpr(cmd).replace(/\n+$/, '')).split('\n')];
    // each step in its own shell, as on the other forges: a `cd` or a `set` stays in it
    const lines = s.blocking === false ? ['set +e', '(', 'set -e', ...body, ')', `corral_rc=$?; set -e; if [ "$corral_rc" -ne 0 ]; then echo "WARNING: ${id} failed, and it is not blocking"; fi`] : ['(', 'set -e', ...body, ')'];
    return ['    - |', ...lines.map((l) => `      ${l}`)];
}
export const renderInstallGitlab = (contract) => [...(active(contract, 'access') ? renderStepGitlab('access', contract.steps.access) : []), ...renderStepGitlab('install', contract.steps.install), ...(active(contract, 'update') ? renderStepGitlab('update', contract.steps.update) : [])].join('\n');
export const renderBuildGitlab = (contract) => renderStepGitlab('build', contract.steps.build).join('\n');
export function renderVerifyStepsGitlab(contract) {
    const lines = [];
    for (const { id, stage } of STEPS)
        if (!SETUP_STEPS.includes(id) && stage === 'verify')
            lines.push(...renderStepGitlab(id, contract.steps[id]));
    if (!lines.some((l) => l.startsWith('    - ')))
        lines.push('    - \'echo "WARNING: ci/ci.yml declares no check: nothing proves this code fit to ship"\'');
    return lines.join('\n');
}
export const renderDeliverGitlab = (contract) => (active(contract, 'deliver') ? renderStepGitlab('deliver', contract.steps.deliver).join('\n') : '');
export const renderProtectGitlab = (contract) => (active(contract, 'protect') ? renderStepGitlab('protect', contract.steps.protect).join('\n') : '');
export const renderTrainStepGitlab = (contract) => [...(active(contract, 'access') ? renderStepGitlab('access', contract.steps.access) : []), ...renderStepGitlab('train', contract.steps.train)].join('\n');
export const renderDocsStepGitlab = (contract) => [...(active(contract, 'access') ? renderStepGitlab('access', contract.steps.access) : []), ...renderStepGitlab('docs', contract.steps.docs)].join('\n');
/** The ids of the sub-workflows a GitLab pipeline must `include` (all the steps that use one). */
export const gitlabIncludes = (contract) => [...new Set(legsOfAll(contract).flatMap((st) => Object.values(st)).filter((s) => s?.use !== undefined).map((s) => libName(s.use)))]
    .map((n) => `  - local: ci/lib/${n}/gitlab.yml`);
/** One job per active security step (they run in parallel; the delivery needs each). Returns { jobs: text, names: [...] }. */
export function renderSecurityJobsGitlab(contract) {
    const names = [];
    const out = [];
    for (const { id } of STEPS.filter((x) => x.stage === 'security')) {
        const s = contract.steps[id];
        if (!active(contract, id)) {
            if (s?.skip !== undefined)
                out.push('', `# ${id}: skipped: ${String(s.skip).replace(/\s+/g, ' ')}`);
            continue;
        }
        const name = `security-${id}`;
        names.push(name);
        out.push('', `${name}:`, '  stage: security', '  needs: [verify]');
        if (s.use !== undefined) {
            out.push(`  extends: .lib-${libName(s.use)}`);
            const vars = inputVars(s.with);
            if (vars.length)
                out.push('  variables:', ...vars);
            if (s.env && Object.keys(s.env).length) {
                if (!vars.length)
                    out.push('  variables:');
                for (const [k, v] of Object.entries(s.env))
                    out.push(`    ${k}: ${scalar(typeof v === 'string' ? glExpr(v) : v)}`);
            }
        }
        else {
            out.push('  image: ubuntu:24.04', '  script:', ...renderStepGitlab(id, s));
        }
        if (s.blocking === false)
            out.push('  allow_failure: true');
    }
    return { jobs: out.join('\n'), names };
}
