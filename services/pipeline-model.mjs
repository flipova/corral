/**
 * The pipeline model: ONE workflow file per kind of project, identical in every repository of that kind, stamped with its
 * own fingerprint. Corral never guesses whether a repository's copy is "the old one": it compares the fingerprint.
 *
 * The file is composed from fragments (src/data/pipeline/): a common skeleton (base.yml, security.yml) and what changes
 * with the kind (node.yml, python.yml, rust.yml, go.yml, docker.yml, generic.yml). Nothing is written twice, so two kinds
 * cannot drift apart.
 */
import { createHash } from 'node:crypto';
import { githubJobBlock, gitlabJobBlock } from './ci-environment.mjs';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KINDS } from './release-kinds.mjs';
import { libMeta } from './ci-lib.mjs';
import { CHANNELS } from './ci/steps.mjs';
import { WORKFLOW_FILE, enterprisePipeline, giteaPipeline, isGithubCom, kindOverrides } from './pipeline-forges.mjs';
import { gather } from './pipeline-gather.mjs';
import { STEPS, deliverSummary, flatten, renderStep, trackContract, trackNames } from './ci-contract.mjs';
import { hasTrain, renderTrainStep, renderTrainStepGitlab, trainHours } from './ci-contract.mjs';
import { renderDeliverGitlab, renderDocsStepGitlab, renderProtectGitlab, gitlabIncludes, hasSecurity, renderBuild, renderBuildGitlab, hasDocs, renderDeliver, renderDocsStep, deliverEnvironment, renderInstall, renderInstallGitlab, renderSecurityJobsGitlab, renderSecuritySteps, renderVerifySteps, renderVerifyStepsGitlab } from './ci-contract.mjs';
export const PIPELINE_VERSION = 4;
export const PIPELINE_FILE = '.github/workflows/release.yml';
export const PIPELINE_NAME = 'release.yml';
const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'pipeline');
const read = (f) => readFileSync(join(DATA, f), 'utf8').replace(/\r\n/g, '\n');
export const fingerprint = (text) => createHash('sha256').update(String(text).replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
const HEADER = /^# corral-pipeline v(\d+)(?: kind:(\w+))?(?: ci:([0-9a-f]+))? sha256:([0-9a-f]+)\n/;
/** "##@ name" lines split a kind file into named sections. */
function sections(text) {
    const out = {};
    let cur = null;
    for (const line of text.split('\n')) {
        const m = /^##@ (\S+)\s*$/.exec(line);
        if (m) {
            cur = m[1];
            out[cur] = [];
            continue;
        }
        if (cur)
            out[cur].push(line);
    }
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join('\n').replace(/\n+$/, '')]));
}
/** A site (or any Node.js part) in a project of another kind: a track of its own, installed with node-install. */
const nodeInside = (kind, c) => kind !== 'node' && /^ci\/lib\/node-install$/.test(String(c?.steps?.install?.use ?? ''));
const nodeFor = (kind, c) => (nodeInside(kind, c) ? '      - uses: actions/setup-node@v6\n        with:\n          node-version: 22\n          package-manager-cache: false' : '');
const lines_ = (...parts) => parts.filter(Boolean).join('\n');
/** `contract` (parsed ci/ci.yml) replaces the built-in install / verify / build steps of the kind; null keeps the built-in model. */
function body(kind0, contract0 = null, where = {}) {
    // a declared kind wins over the detected one; a single track is the plain pipeline
    const kind = contract0?.kind ?? kind0;
    // version 3 with several tracks: one verify and one deliver job per track, each after the previous one
    if (contract0?.stages && contract0.stages.length > 1)
        return composeStages(kind0, contract0, where);
    const v2 = (contract0?.version ?? 0) >= 2;
    const nothingToDeliver = v2 && deliverSummary(contract0).skipped;
    const contract = flatten(contract0);
    if (!Object.hasOwn(KINDS, kind))
        throw new Error(`unknown pipeline kind: ${kind}`);
    // anywhere but on github.com, the delivery of the kind is the one of data/pipeline-forge/kinds.yml
    const k = { ...sections(read(`${kind}.yml`)), ...(where.elsewhere ? kindOverrides(kind, where) : {}) };
    const lang = KINDS[kind].codeql;
    const legacy = {
        setup: k.setup ?? lines_(k.toolchain, k.install),
        deliverSetup: k.deliver_setup ?? lines_(k.deliver_toolchain, k.deliver_install, k.deliver_after_install),
        stamp: k.stamp === undefined ? '' : lines_(k.stamp, k.stamp_build),
    };
    const fromContract = contract && {
        setup: lines_(k.toolchain ?? k.setup, nodeFor(kind, contract), renderInstall(contract)),
        deliverSetup: k.deliver_setup ?? lines_(k.deliver_toolchain, k.deliver_toolchain === undefined ? '' : renderInstall(contract), k.deliver_after_install),
        stamp: k.stamp === undefined ? '' : lines_(k.stamp, k.stamp_build === undefined ? '' : renderBuild(contract)),
    };
    const use = fromContract ?? legacy;
    // version 2, nothing delivered by any track: the deliver job sets nothing up and builds nothing, it says so and ends cleanly
    if (nothingToDeliver && fromContract) {
        use.deliverSetup = '';
        use.stamp = '';
    }
    // parallel tracks: the per-track parts are rendered for each track and guarded by `if: matrix.track == '<name>'`
    const tracks = trackNames(contract);
    if (contract && tracks.length && fromContract) {
        const each = (render) => perTrack(contract, tracks, render);
        use.setup = each((c) => lines_(k.toolchain ?? k.setup, nodeFor(kind, c), renderInstall(c)));
        use.deliverSetup = k.deliver_setup ?? each((c) => lines_(k.deliver_toolchain, k.deliver_toolchain === undefined ? '' : renderInstall(c), k.deliver_after_install));
        use.stamp = k.stamp === undefined ? '' : each((c) => lines_(k.stamp, k.stamp_build === undefined ? '' : renderBuild(c)));
    }
    // with a contract the security job is made of its security steps (sub-workflows of the registry); without one, the built-in Semgrep job
    const secured = contract ? hasSecurity(contract) : Boolean(lang);
    // a security sub-workflow may ask its job for more token permissions (meta.permissions: codeql reads its own API with security-events: read)
    const securityPermissions = contract && secured ? [...new Set(STEPS.filter((x) => x.stage === 'security').flatMap(({ id }) => { const use = contract.steps[id]?.use; return use && contract.steps[id].skip === undefined ? (libMeta(String(use).replace(/^ci\/lib\//, ''))?.permissions ?? []) : []; }))] : [];
    const security = contract ? (secured ? read('security-contract.yml').replace('@SECURITY_PERMISSIONS@', securityPermissions.map((x) => `\n      ${x}`).join('')).replace('@SECURITY_STEPS@', renderSecuritySteps(contract)) : '') : (lang ? read('security.yml').replace('@LANG@', lang) : '');
    const docs = contract && hasDocs(contract), train = contract && hasTrain(contract);
    const needs = ['integrity', 'verify', ...(secured ? ['security'] : []), 'deliver', ...(docs ? ['docs', 'pages'] : []), ...(train ? ['train'] : [])];
    // a delivery declared in the contract replaces the kind's own; a sub-workflow may ask the job for more token permissions (meta.permissions)
    // a delivery that publishes built files (Cloudflare Pages) on a kind whose deliver job builds nothing: install and build first
    // the protect step (obfuscation) runs on what is published: after that build, right before the delivery
    const deliverOf = (c) => {
        const d = renderDeliver(c);
        const prebuilt = d && c.steps.deliver?.use && libMeta(String(c.steps.deliver.use).replace(/^ci\/lib\//, ''))?.prebuilt;
        const protect = renderStep('protect', c.steps.protect).filter((l) => !l.startsWith('      #')).join('\n');
        const rebuild = prebuilt && k.stamp_build === undefined ? lines_(nodeFor(kind, c), k.deliver_toolchain === undefined ? renderInstall(c) : '', renderBuild(c)) : '';
        return lines_(rebuild, protect, d || notPublished(c) || (k.deliver ?? ''));
    };
    const legs = contract && tracks.length ? tracks.map((n) => trackContract(contract, n)) : contract ? [contract] : [];
    const delivery = !contract ? '' : tracks.length ? (legs.some((c) => renderDeliver(c)) ? 'tracks' : '') : renderDeliver(contract);
    const deliverText = !contract ? (k.deliver ?? '') : tracks.length ? perTrack(contract, tracks, deliverOf) : deliverOf(contract);
    const extraPermissions = delivery ? legs.flatMap((c) => (c.steps.deliver?.use ? (libMeta(String(c.steps.deliver.use).replace(/^ci\/lib\//, ''))?.permissions ?? []) : [])) : [];
    const permissions = [...new Set([...(k.deliver_permissions ?? '').split('\n').filter(Boolean), ...extraPermissions.map((x) => `      ${x}`)])].join('\n');
    const denv = deliverEnvironment(contract);
    const vals = {
        SECURITY: security.replace(/\n+$/, '') + (security ? '\n' : ''), VERIFY_NAME: (k.verify_name ?? '') + (tracks.length ? ' · ${{ matrix.track }}' : ''), VERIFY_STRATEGY: withTracks(runtimesOf(k.verify_strategy ?? '', contract), tracks, false), VERIFY_CONTAINER: githubJobBlock(contract, 'verify'), DELIVER_CONTAINER: lines_(withTracks('', tracks, true), githubJobBlock(contract, 'deliver')), SETUP: use.setup, INTEGRITY_CI: contract ? read('integrity-ci.yml').replace(/\n+$/, '') : '',
        VERIFY: contract ? (tracks.length ? verifyByTrack(contract, tracks) : renderVerifySteps(contract)) : (k.verify ?? ''), DELIVER_NEEDS: secured ? 'security' : 'verify', DELIVER_PERMISSIONS: permissions, DELIVER_SETUP: use.deliverSetup,
        DOCS: docs ? read('docs-contract.yml').replace('@DOCS_STEP@', renderDocsStep(contract)).replace(/\n+$/, '') + '\n\n' : '',
        TRAIN: train ? read('train-contract.yml').replace('@TRAIN_TIMEOUT@', () => String(trainHours(contract) * 60)).replace('@TRAIN_SETUP@\n', () => (k.toolchain ?? k.setup ? `${String(k.toolchain ?? k.setup).replace(/\n+$/, '')}\n` : '')).replace('@TRAIN_STEP@', () => renderTrainStep(contract)).replace(/\n+$/, '') + '\n\n' : '',
        TRAIN_INPUTS: train ? read('train-inputs.yml') : '', TRAIN_NAME: train ? "  || github.event_name == 'workflow_dispatch' && inputs.train && format('train · {0} · {1}', inputs.train, inputs.where)" : '',
        // a second run on the branch must not stop a training of several hours
        TRAIN_GROUP: train ? "${{ inputs.train && format('-train-{0}', inputs.train) }}" : '', TRAIN_KEEP: train ? ' && !inputs.train' : '',
        DELIVER_ENVIRONMENT: denv.value, DELIVER_NAME: denv.expression ? `"deliver (\${{ ${denv.expression} }})${tracks.length ? ' · ${{ matrix.track }}' : ''}"` : `deliver (${denv.value})${tracks.length ? ' · ${{ matrix.track }}' : ''}`,
        PR_BRANCHES: contract?.dependencies ? `main, ${contract.dependencies.branch}` : 'main',
        // a step that repairs itself (fix:) pushes its repair to corral/fix/<branch> and opens a pull request
        VERIFY_PERMISSIONS: contract && legs.some((c) => STEPS.some((x) => x.stage === 'verify' && c.steps[x.id]?.fix !== undefined && c.steps[x.id].skip === undefined && c.steps[x.id].use === undefined)) ? '    permissions:\n      contents: write\n      pull-requests: write' : '',
        VERIFY_ADVISORY: contract?.dependencies ? `    continue-on-error: \${{ github.event_name == 'pull_request' && github.base_ref == '${contract.dependencies.branch}' }}` : '',
        STAMP: use.stamp, DELIVER: deliverText, SUMMARY_NEEDS: needs.join(', '), SUMMARY_STEPS: read('summary-steps.yml').replace(/\n+$/, ''), KIND: kind, VERIFY_HINT: contract ? 'the steps of `ci/ci.yml` (edit it, then `corral ci sync`)' : (k.verify_hint ?? ''), DELIVER_HINT: deliverSkipped(contract) ? 'nothing published: the tag and the GitHub release are the delivery (deliver: skip in `ci/ci.yml`)' : delivery ? 'the `deliver` step of `ci/ci.yml` (edit it, then `corral ci sync`)' : (k.deliver_hint ?? ''),
    };
    const lines = [];
    for (const line of read('base.yml').split('\n')) {
        const whole = /^@([A-Z_]+)@$/.exec(line);
        if (whole) {
            const v = vals[whole[1]];
            if (v)
                lines.push(...v.replace(/\n$/, '').split('\n'));
            continue;
        }
        lines.push(line.replace(/@([A-Z_]+)@/g, (_, n) => vals[n] ?? ''));
    }
    // several tracks deliver side by side: whichever finishes first creates the GitHub release, the others find it
    const out = lines.join('\n');
    return tracks.length ? out.replace(/^(\s+)gh release create "\$GITHUB_REF_NAME" (.*)$/m, '$1gh release create "$GITHUB_REF_NAME" $2 || gh release view "$GITHUB_REF_NAME" >/dev/null') : out;
}
/** The version-sync the `new version` job runs (data/pipeline/version-sync.js, bundled): written into the repository beside the pipeline. */
export const VERSION_SYNC_FILE = 'ci/lib/version-sync/version-sync.bundle';
export const versionSyncScript = () => read('version-sync.js');
/** The verify steps of every track, step by step: a step every track runs the same way is written once, unguarded. */
function verifyByTrack(contract, tracks) {
    const parts = STEPS.filter((s) => s.stage === 'verify' && s.id !== 'install' && s.id !== 'access' && s.id !== 'update').map((s) => perTrack(contract, tracks, (c) => renderStep(s.id, c.steps[s.id]).join('\n'))).filter(Boolean);
    return parts.some((p) => /^\s+- name:/m.test(p)) ? parts.join('\n') : perTrack(contract, tracks, renderVerifySteps);
}
/** The matrix over the tracks, added to a job's strategy (verify: next to the runtimes, never cancelled; deliver: one failure cancels the others). */
function withTracks(strategy, tracks, failFast) {
    if (!tracks.length)
        return strategy;
    const line = `        track: [${tracks.join(', ')}]`;
    if (/^\s+matrix:\s*$/m.test(strategy))
        return strategy.replace(/^(\s+matrix:\s*)$/m, `$1\n${line}`);
    return ['    strategy:', `      fail-fast: ${failFast}`, '      matrix:', line].join('\n');
}
/**
 * Renders a part of the job once per track and guards each step with `if: matrix.track == '<name>'` (combined with the step's own
 * `if:`). When every track renders the same text, it is written once, unguarded.
 */
export function perTrack(contract, tracks, render) {
    const texts = tracks.map((n) => render(trackContract(contract, n)));
    if (texts.every((x) => x === texts[0]))
        return texts[0];
    return texts.map((text, i) => guard(text, tracks[i])).filter(Boolean).join('\n');
}
function guard(text, track) {
    const cond = `matrix.track == '${track}'`;
    const out = [];
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        out.push(line.replace(/^(\s+# [\w-]+): skipped/, `$1 (${track}): skipped`));
        const m = /^(\s*)- (name|uses|run): ?/.exec(line);
        if (!m)
            continue;
        const pad = `${m[1]}  `;
        // the step's own `if:` (before its next sibling step), combined with the track's
        let j = i + 1;
        let own = -1;
        for (; j < lines.length && !new RegExp(`^${m[1]}- `).test(lines[j]) && (lines[j].startsWith(pad) || !lines[j].trim()); j++)
            if (lines[j].startsWith(`${pad}if: `)) {
                own = j;
                break;
            }
        if (own >= 0)
            lines[own] = `${pad}if: ${cond} && (${lines[own].slice(pad.length + 4).replace(/^\$\{\{\s*|\s*\}\}$/g, '')})`;
        else
            out.push(`${pad}if: ${cond}`);
    }
    return out.join('\n');
}
/** The jobs of a workflow body: [header lines before `jobs:`, ordered [name, lines]]. */
function splitJobs(text) {
    const lines = text.split('\n');
    const at = lines.indexOf('jobs:');
    const head = lines.slice(0, at + 1);
    const jobs = [];
    for (const l of lines.slice(at + 1)) {
        const m = /^ {2}([a-z][\w-]*):$/.exec(l);
        if (m)
            jobs.push([m[1], [l]]);
        else if (jobs.length)
            jobs[jobs.length - 1][1].push(l);
    }
    return [head, jobs];
}
const renameJob = (lines, name, title) => lines.map((l, i) => (i === 0 ? `  ${name}:` : /^ {4}name: /.test(l) ? l.replace(/^( {4}name: )("?)(.*)$/, `$1$2${title} · $3`) : l));
const setNeeds = (lines, needs) => lines.map((l) => (/^ {4}needs: /.test(l) ? `    needs: ${needs.length === 1 ? needs[0] : `[${needs.join(', ')}]`}` : l));
/**
 * Version 3 with several tracks: each track is rendered alone (its lanes as a matrix), then its verify and deliver jobs are taken in
 * order: verify-<track> after the previous verify, deliver-<track> after the previous delivery (the first after the security job and
 * every verify), each with the GitHub release step (created once, files attached by each). The security and docs jobs (from the first track) run once.
 */
function composeStages(kind, c, where) {
    const stages = c.stages;
    const parts = stages.map((st) => splitJobs(body(kind, { ...c, stages: undefined, steps: st.steps, tracks: st.lanes }, where)));
    const [head, first] = parts[0];
    const job = (i, name) => parts[i][1].find(([n]) => n === name)?.[1] ?? [];
    const has = (name) => first.some(([n]) => n === name);
    const verifies = stages.map((s) => `verify-${s.name}`);
    const delivers = stages.map((s) => `deliver-${s.name}`);
    const out = [...head];
    for (const [name, lines] of first) {
        if (name === 'verify')
            stages.forEach((s, i) => out.push(...setNeeds(renameJob(job(i, 'verify'), verifies[i], s.name), [i ? verifies[i - 1] : 'integrity'])));
        else if (name === 'deliver')
            stages.forEach((s, i) => {
                const lines2 = setNeeds(renameJob(job(i, 'deliver'), delivers[i], s.name), i ? [delivers[i - 1]] : [...(has('security') ? ['security'] : []), ...verifies]);
                // every delivery ends with the GitHub release: the first creates it, each attaches the files it left in
                // $RUNNER_TEMP/release-assets (a runner does not see the files of another)
                out.push(...lines2);
            });
        else if (name === 'security')
            out.push(...setNeeds(lines, verifies));
        else if (name === 'pages')
            out.push(...setNeeds(lines, ['docs', delivers[delivers.length - 1]]));
        else if (name === 'train')
            out.push(...setNeeds(lines, ['integrity', ...verifies]));
        else if (name === 'summary')
            out.push(...lines.map((l) => (/^ {4}needs: \[/.test(l) ? l.replace(/\bverify\b/, verifies.join(', ')).replace(/\bdeliver\b/, delivers.join(', ')) : l)));
        else
            out.push(...lines);
    }
    return out.join('\n');
}
/** `runtimes:` of the contract replaces the versions of the kind's verify matrix (`node: [20, 22]`). */
const runtimesOf = (strategy, contract) => (contract?.runtimes?.length ? strategy.replace(/^(\s+\w+: )\[[^\]]*\]$/m, `$1[${contract.runtimes.join(', ')}]`) : strategy);
/**
 * The runner of every job is the variable CORRAL_RUNS_ON (a JSON string or array, set on the organization or the
 * repository), GitHub's ubuntu-latest when it is not set: the switch between hosted and self-hosted runners needs no
 * regeneration (see the runners plugin). A pull request from a fork always runs on GitHub's machines: the code of a
 * stranger never reaches a self-hosted runner.
 */
export const RUNS_ON = "${{ fromJSON((github.event.pull_request.head.repo.fork && '\"ubuntu-latest\"') || vars.CORRAL_RUNS_ON || '\"ubuntu-latest\"') }}";
const routed = (text) => text.replace(/^( {4}runs-on:[ \t]*)(?:ubuntu-latest|\$\{\{ fromJSON\(vars\.CORRAL_RUNS_ON \|\| '"ubuntu-latest"'\) \}\})([ \t]*(?:#.*)?)$/gm, `$1${RUNS_ON}$2`);
/**
 * A tag already verified by its pull request (the integrity job says so, see base.yml): the first verify jobs (those
 * that need the integrity) are skipped, the jobs after them follow, and the deliveries that needed them still run when
 * nothing failed and the integrity passed.
 */
const VERIFIED = "${{ needs.integrity.outputs.verified != 'true' }}";
const DELIVER_IF = "${{ always() && startsWith(github.ref, 'refs/tags/') && needs.integrity.result == 'success' && !contains(needs.*.result, 'failure') && !contains(needs.*.result, 'cancelled') }}";
// At job level needs.* can include skipped ancestors. Require success only from the declared dependencies.
function afterIf(dependencies) {
    const passed = dependencies.split(',').map((id) => "needs." + id.trim() + ".result == 'success'");
    return "${{ !cancelled() && startsWith(github.ref, 'refs/tags/') && " + passed.join(' && ') + " }}";
}
function skipVerified(text) {
    const lines = text.split('\n');
    const out = [];
    let job = '';
    for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        const j = /^  ([a-z0-9_-]+):$/.exec(l);
        if (j) job = j[1];
        if (/^verify/.test(job) && l === '    needs: integrity') { out.push(l, `    if: ${VERIFIED}`); continue; }
        const n = /^    needs: \[?([^\]]*)\]?$/.exec(l);
        // the jobs after the first deliveries (other lanes, the documentation pages): GitHub skips a job when an
        // ancestor was skipped, even if its own needs passed; they run when their own needs ran and passed
        if ((/^deliver/.test(job) || job === 'pages') && n && !/\b(verify[a-z0-9_-]*|security)\b/.test(n[1])) {
            let k = i + 1;
            while (/^ {4}#/.test(lines[k] ?? '')) k++;
            if (lines[k] === "    if: startsWith(github.ref, 'refs/tags/')") {
                out.push(l, ...lines.slice(i + 1, k), `    if: ${afterIf(n[1])}`);
                i = k;
                continue;
            }
        }
        if (/^deliver/.test(job) && n && /\b(verify[a-z0-9_-]*|security)\b/.test(n[1])) {
            const needs = n[1].split(',').map((x) => x.trim()).filter(Boolean);
            out.push(`    needs: [${['integrity', ...needs.filter((x) => x !== 'integrity')].join(', ')}]`);
            if (lines[i + 1] === "    if: startsWith(github.ref, 'refs/tags/')") { out.push(`    if: ${DELIVER_IF}`); i++; }
            continue;
        }
        out.push(l);
    }
    return out.join('\n');
}
const stamped = (b, kind, contract) => `# corral-pipeline v${PIPELINE_VERSION} kind:${contract?.kind ?? kind}${contract ? ` ci:${contract.fp}` : ''} sha256:${fingerprint(b)}\n${b}`;
const gathered = (text, contract) => (contract?.gather ? gather(text) : text);
/** `where`: { host } of the repository; a host that is not github.com is a GitHub Enterprise Server. */
export const renderPipeline = (kind = 'node', contract = null, where = {}) => {
    if (isGithubCom(where.host))
        return stamped(gathered(routed(skipVerified(body(kind, contract))), contract), kind, contract);
    return stamped(gathered(enterprisePipeline(routed(skipVerified(body(kind, contract, { elsewhere: true, host: `containers.${where.host}` }))), where.host), contract), kind, contract);
};
/** Gitea and Forgejo: the same jobs, written with what these forges have (services/pipeline-forges.mjs). */
export const renderGiteaPipeline = (forge) => (kind = 'node', contract = null, where = {}) => {
    const text = skipVerified(body(kind, contract, { elsewhere: true, host: where.host }));
    return stamped(giteaPipeline(text, forge, { env: deliverEnvironment(contract) }), kind, contract);
};
// --- GitLab CI -----------------------------------------------------------------------------------------------------------
// The same model for GitLab: ONE .gitlab-ci.yml per kind, stamped with its own fingerprint, with the same jobs in the same
// order (integrity → verify → deliver → release). The fragments live in src/data/pipeline-gitlab/.
export const GITLAB_PIPELINE_FILE = '.gitlab-ci.yml';
const GL_DATA = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'pipeline-gitlab');
const glRead = (f) => readFileSync(join(GL_DATA, f), 'utf8').replace(/\r\n/g, '\n');
/** The keys of a job from two sources: `variables:` and `services:` are merged, a key is never written twice. */
function jobKeys(a, b) {
    const read = (t) => { const m = new Map(); let cur; for (const l of String(t ?? '').split('\n').filter(Boolean)) { const k = /^ {2}(\w+):(.*)$/.exec(l); if (k) m.set(cur = k[1], k[2].trim() ? [`    ${k[2].trim()}`] : []); else m.get(cur).push(l); } return m; };
    const one = read(a);
    const two = read(b);
    const list = (ls) => ls.flatMap((l) => (/^ {4}\[.*\]$/.test(l) ? l.trim().slice(1, -1).split(',').map((x) => `    - ${x.trim()}`) : [l]));
    for (const [k, v] of two) one.set(k, one.has(k) ? [...list(one.get(k)), ...list(v)] : v);
    return [...one].map(([k, v]) => (v.length === 1 && /^ {4}[[{]/.test(v[0]) ? `  ${k}: ${v[0].trim()}` : [`  ${k}:`, ...v].join('\n'))).join('\n');
}
function gitlabBody(kind0, contract = null) {
    const kind = contract?.kind ?? kind0;
    if (!Object.hasOwn(KINDS, kind))
        throw new Error(`unknown pipeline kind: ${kind}`);
    // several tracks, or lanes: one job per track and lane, chained by `needs`
    if (contract && ((contract.stages?.length ?? 0) > 1 || trackNames(flatten(contract)).length > 1))
        return composeGitlab(kind, contract);
    contract = flatten(contract);
    const k = sections(glRead(`${kind}.yml`));
    // a delivery that publishes built files (Cloudflare, a site): installed and built first, whatever the kind
    const pagesDelivery = !!(contract && libMeta(contract.steps.deliver?.use?.replace(/^ci\/lib\//, ''))?.prebuilt);
    const delivery = contract ? renderDeliverGitlab(contract) : '';
    const denv = deliverEnvironment(contract);
    const channelEnvs = denv.expression ? CHANNELS.filter((x) => x !== 'latest').map((ch) => [ch, contract.environments[ch] ?? contract.environments.latest ?? 'production']) : [];
    const docs = contract && hasDocs(contract), train = contract && hasTrain(contract);
    const site = nodeInside(kind, contract);
    const runtime = contract?.runtimes?.length && !site ? { node: ['NODE', 'node'], python: ['PYTHON', 'python'], go: ['GO', 'golang'], rust: ['RUST', 'rust'] }[kind] : null;
    const sec = contract ? renderSecurityJobsGitlab(contract) : { jobs: '', names: [] };
    const includes = contract ? gitlabIncludes(contract) : [];
    const legacy = {
        deliverSetup: k.deliver_setup ?? lines_(k.deliver_before, k.deliver_install),
        stamp: k.stamp === undefined ? '' : lines_(k.stamp, k.stamp_build),
    };
    const use = contract ? {
        setup: renderInstallGitlab(contract),
        verify: renderVerifyStepsGitlab(contract),
        deliverSetup: k.deliver_setup ?? lines_(k.deliver_before, k.deliver_install === undefined ? '' : renderInstallGitlab(contract)),
        stamp: k.stamp === undefined ? '' : lines_(k.stamp, k.stamp_build === undefined ? '' : renderBuildGitlab(contract)),
    } : { setup: k.setup ?? '', verify: k.verify ?? '', ...legacy };
    const vals = {
        KIND: kind, VERIFY_HINT: k.verify_hint ?? '', DELIVER_HINT: deliverSkipped(contract) ? 'nothing published: the tag and the GitLab release are the delivery' : delivery ? 'the `deliver` step of `ci/ci.yml` (edit it, then `corral ci sync`)' : (k.deliver_hint ?? ''), IMAGE: contract?.image?.verify ?? (site ? 'node:22-bookworm' : runtime ? `${runtime[1]}:$${runtime[0]}` : k.image) ?? 'ubuntu:24.04',
        DELIVER_IMAGE: contract?.image?.deliver ?? (site ? 'node:22-bookworm' : pagesDelivery && kind === 'generic' ? 'node:22' : k.deliver_image ?? k.image ?? 'ubuntu:24.04'),
        VERIFY_EXTRA: jobKeys(runtime ? lines_(String(k.verify_extra ?? '').replace(/^ {2}parallel:\n(?: {4}.*\n?)*/m, ''), `  parallel:\n    matrix:\n      - ${runtime[0]}: [${contract.runtimes.map((v) => JSON.stringify(String(v))).join(', ')}]`) : k.verify_extra, gitlabJobBlock(contract, 'verify')), SETUP: use.setup, VERIFY: use.verify,
        VERIFY_RULES: contract?.dependencies ? `  rules:\n    - if: $CI_MERGE_REQUEST_TARGET_BRANCH_NAME == ${JSON.stringify(contract.dependencies.branch)}\n      allow_failure: true\n    - when: on_success` : '',
        // the environment follows the channel of the tag: its CI/CD variables (scope of the environment) are the ones the delivery reads
        TAG_ENVIRONMENTS: channelEnvs.length ? [...channelEnvs.map(([ch, e]) => `    - if: $CI_COMMIT_TAG =~ /-${ch}/\n      variables:\n        CORRAL_ENVIRONMENT: ${e}`), `    - if: $CI_COMMIT_TAG\n      variables:\n        CORRAL_ENVIRONMENT: ${contract.environments.latest ?? 'production'}`].join('\n') : '    - if: $CI_COMMIT_TAG',
        ENVIRONMENT: channelEnvs.length ? '$CORRAL_ENVIRONMENT' : denv.value,
        DOCS_JOBS: docs ? glRead('docs.yml').replace('@DOCS_STEP@', renderDocsStepGitlab(contract)).replace(/\n+$/, '') : '',
        TRAIN_JOB: train ? glRead('train.yml').replace('@TRAIN_NEEDS@', 'verify').replace('@TRAIN_IMAGE@', () => contract?.image?.verify ?? k.image ?? 'python:3.12-bookworm').replace('@TRAIN_HOURS@', () => String(trainHours(contract))).replace('@TRAIN_STEP@', () => renderTrainStepGitlab(contract)).replace(/\n+$/, '') : '',
        DELIVER_EXTRA: jobKeys(pagesDelivery ? '' : k.deliver_extra, gitlabJobBlock(contract, 'deliver')),
        DELIVER_SETUP: pagesDelivery ? renderInstallGitlab(contract) : use.deliverSetup,
        STAMP: pagesDelivery && k.stamp_build === undefined ? lines_(use.stamp, renderBuildGitlab(contract)) : use.stamp,
        DELIVER: lines_(contract ? renderProtectGitlab(contract) : '', delivery || notPublishedGitlab(contract) || (k.deliver ?? '')),
        INCLUDES: includes.length ? `include:\n${includes.join('\n')}` : '', INTEGRITY_CI: contract ? glRead('integrity-ci.yml').replace(/\n+$/, '') : '',
        STAGES: sec.names.length ? '[integrity, verify, security, deliver, release]' : '[integrity, verify, deliver, release]',
        SECURITY_JOBS: sec.jobs, DELIVER_NEEDS: `[${['verify', ...sec.names].join(', ')}]`,
    };
    const lines = [];
    for (const line of glRead('base.yml').split('\n')) {
        const whole = /^@([A-Z_]+)@$/.exec(line);
        if (whole) {
            const v = vals[whole[1]];
            if (v)
                lines.push(...v.replace(/\n$/, '').split('\n'));
            continue;
        }
        lines.push(line.replace(/@([A-Z_]+)@/g, (_, n) => vals[n] ?? ''));
    }
    return lines.join('\n');
}
/** Top-level blocks of a GitLab file: [header lines, ordered [key, lines]]. */
function splitTop(text) {
    const head = [];
    const blocks = [];
    for (const l of text.split('\n')) {
        const m = /^([a-z][\w:-]*):(?: .*)?$/.exec(l);
        if (m)
            blocks.push([m[1], [l]]);
        else if (blocks.length)
            blocks[blocks.length - 1][1].push(l);
        else
            head.push(l);
    }
    return [head, blocks];
}
const glNeeds = (lines, needs) => lines.map((l) => (/^ {2}needs: /.test(l) ? `  needs: [${needs.join(', ')}]` : l));
const glRename = (lines, name) => [`${name}:`, ...lines.slice(1)];
/**
 * GitLab, several tracks or lanes: every track × lane is rendered alone and its verify and deliver jobs are taken: verify-<track>-<lane>
 * needs the verify jobs of the previous track, the first deliver jobs need every verify and security job, the next ones the deliver
 * jobs of the previous track, and the release the last ones. The included sub-workflows are those of every track and lane.
 */
function composeGitlab(kind, c) {
    const stages = c.stages?.length ? c.stages : [{ name: 'main', steps: c.steps, lanes: c.tracks }];
    const multi = stages.length > 1;
    const legs = stages.map((st) => (st.lanes && Object.keys(st.lanes).length ? Object.entries(st.lanes).map(([lane, l]) => ({ lane, steps: { ...st.steps, ...l.steps } })) : [{ lane: null, steps: st.steps }]));
    const name = (base, i, lane) => [base, multi ? stages[i].name : null, lane].filter(Boolean).join('-');
    const render = (steps) => splitTop(gitlabBody(kind, { ...c, stages: undefined, tracks: undefined, steps }));
    const parts = legs.map((ls) => ls.map((l) => render(l.steps)));
    const [head, first] = parts[0][0];
    const verifies = legs.map((ls, i) => ls.map((l) => name('verify', i, l.lane)));
    const delivers = legs.map((ls, i) => ls.map((l) => name('deliver', i, l.lane)));
    const security = first.map(([k]) => k).filter((k) => k.startsWith('security-'));
    const block = (p, key) => p[1].find(([k]) => k === key)?.[1] ?? [];
    const includes = gitlabIncludes(c);
    const out = [...head];
    for (const [key, lines] of first) {
        if (key === 'include') {
            if (includes.length)
                out.push('include:', ...includes, '');
        }
        else if (key === 'verify')
            legs.forEach((ls, i) => ls.forEach((_l, j) => out.push(...glNeeds(glRename(block(parts[i][j], 'verify'), verifies[i][j]), i ? verifies[i - 1] : ['integrity']))));
        else if (key === 'deliver')
            legs.forEach((ls, i) => ls.forEach((_l, j) => out.push(...glNeeds(glRename(block(parts[i][j], 'deliver'), delivers[i][j]), i ? delivers[i - 1] : [...verifies.flat(), ...security]))));
        else if (key.startsWith('security-'))
            out.push(...glNeeds(lines, verifies.flat()));
        else if (key === 'pages')
            out.push(...glNeeds(lines, ['docs', ...delivers.flat()]));
        else if (key === 'train')
            out.push(...glNeeds(lines, verifies.flat()));
        else if (key === 'release')
            // every delivery: the release attaches the files of each
            out.push(...glNeeds(lines, delivers.flat()));
        else
            out.push(...lines);
    }
    if (includes.length && !first.some(([k]) => k === 'include')) {
        const at = out.findIndex((l) => /^workflow:/.test(l));
        out.splice(at < 0 ? head.length : at, 0, 'include:', ...includes, '');
    }
    return out.join('\n');
}
export const renderGitlabPipeline = (kind = 'node', contract = null) => {
    const b = gitlabBody(kind, contract);
    return `# corral-pipeline v${PIPELINE_VERSION} kind:${contract?.kind ?? kind}${contract ? ` ci:${contract.fp}` : ''} sha256:${fingerprint(b)}\n${b}`;
};
/**
 * missing     no file
 * unmanaged   no Corral header: a starter copy or a hand-written file
 * modified    header present but the body was edited (a bot, a human)
 * wrong-kind  untouched model, but for another kind of project than this repository
 * outdated    untouched, but written by an older model
 * current     byte for byte the model of this Corral for this kind
 */
/** `deliver: { skip: reason }`: the project does not publish to a registry. The tag and the GitHub release are the delivery, so the job only says so. */
export const deliverSkipped = (contract) => deliverSummary(contract).skipped;
const skipText = (contract) => String(deliverSummary(contract).reason ?? '').replace(/\s+/g, ' ').replace(/["`$\\]/g, '');
const notPublished = (contract) => (deliverSkipped(contract) ? `      - name: deliver (not published)\n        run: |\n          echo "Nothing deployed (${skipText(contract)}). The tag and the GitHub release are the delivery."` : '');
const notPublishedGitlab = (contract) => (deliverSkipped(contract) ? `    - |\n      echo "Nothing deployed (${skipText(contract)}). The tag and the release are the delivery."` : '');
export function inspectPipeline(text, kind = 'node', render = renderPipeline, contract = null) {
    if (text == null)
        return { state: 'missing' };
    const t = String(text).replace(/\r\n/g, '\n');
    if (t === render(kind, contract))
        return { state: 'current', version: PIPELINE_VERSION, kind };
    const m = HEADER.exec(t);
    if (!m)
        return { state: 'unmanaged' };
    const actual = fingerprint(t.slice(m[0].length));
    if (actual !== m[4])
        return { state: 'modified', version: +m[1], kind: m[2] ?? null, declared: m[4], actual };
    if (m[2] && m[2] !== (contract?.kind ?? kind))
        return { state: 'wrong-kind', version: +m[1], kind: m[2] };
    if (m[3] && !contract)
        return { state: 'contract-missing', version: +m[1], kind: m[2] ?? null };
    if (m[3] && contract && m[3] !== contract.fp)
        return { state: 'contract-changed', version: +m[1], kind: m[2] ?? null };
    return { state: 'outdated', version: +m[1], kind: m[2] ?? null };
}
export const PIPELINE_ADVICE = {
    missing: 'no pipeline file',
    unmanaged: 'not managed by Corral (a starter copy or a hand-written file)',
    modified: 'edited since Corral wrote it (a bot such as Dependabot, or a hand edit)',
    'wrong-kind': 'the model of another kind of project',
    'contract-changed': 'generated from an older ci/ci.yml: the contract was edited without regenerating (corral ci sync)',
    'contract-missing': 'generated from a ci/ci.yml that is not in the repository any more',
    'bad-contract': 'ci/ci.yml is invalid',
    outdated: 'written by an older model',
    current: 'matches the model',
};
/**
 * The pipeline of a forge: where the file lives, what it is called, how it is rendered and inspected.
 * Gitea and Forgejo run the GitHub model with their own release, tokens and registry (services/pipeline-forges.mjs);
 * GitLab has its own .gitlab-ci.yml model.
 */
export const PIPELINES = {
    github: { id: 'github', file: PIPELINE_FILE, name: PIPELINE_NAME, label: 'GitHub Actions workflow', render: renderPipeline },
    gitea: { id: 'gitea', file: WORKFLOW_FILE.gitea, name: PIPELINE_NAME, label: 'Gitea Actions workflow', render: renderGiteaPipeline('gitea') },
    forgejo: { id: 'forgejo', file: WORKFLOW_FILE.forgejo, name: PIPELINE_NAME, label: 'Forgejo Actions workflow', render: renderGiteaPipeline('forgejo') },
    gitlab: { id: 'gitlab', file: GITLAB_PIPELINE_FILE, name: GITLAB_PIPELINE_FILE, label: 'GitLab CI pipeline', render: renderGitlabPipeline },
};
for (const p of Object.values(PIPELINES)) p.inspect = (t, k, contract = null, where = {}) => inspectPipeline(t, k, (kind, c) => p.render(kind, c, where), contract);
export const pipelineOf = (forgeId) => PIPELINES[forgeId] ?? PIPELINES.github;
