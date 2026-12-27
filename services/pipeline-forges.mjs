/**
 * The pipeline of the forges that run GitHub Actions workflows without being github.com: Gitea, Forgejo (Codeberg) and
 * GitHub Enterprise Server. It is the GitHub model, job for job, where only what belongs to github.com is replaced:
 *   - Gitea / Forgejo: the `gh` command and its API (release, start of the pipeline on a tag, summary, repairs), the
 *     permissions, the deployment environments, GitHub Pages, the trusted publishing of npm and PyPI, ghcr.io;
 *   - GitHub Enterprise: `gh` told its host, the registry of the instance, no trusted publishing.
 * The replaced parts are in data/pipeline-forge/.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'pipeline-forge');
const sectionsOf = (file) => {
    const out = {};
    let cur;
    for (const l of readFileSync(join(DATA, file), 'utf8').replace(/\r\n/g, '\n').split('\n')) {
        const m = /^##@ (\S+)$/.exec(l);
        if (m) out[cur = m[1]] = [];
        else if (cur) out[cur].push(l);
    }
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join('\n').replace(/\n+$/, '')]));
};
export const isGitea = (forge) => forge === 'gitea' || forge === 'forgejo';
/** github.com itself, also behind an ssh alias (github.com-work) or its ssh host. */
export const isGithubCom = (host) => !host || /^(ssh\.)?github\.com(-|$)/.test(host);
export const WORKFLOW_FILE = { gitea: '.gitea/workflows/release.yml', forgejo: '.forgejo/workflows/release.yml' };
/** The runner of a job when CORRAL_RUNS_ON is not set: the label the runner of each forge gets by default. */
const DEFAULT_RUNNER = { gitea: 'ubuntu-latest', forgejo: 'docker' };
/** The container registry of an instance. */
export const registryOf = (forge, host) => (isGitea(forge) ? host || 'the host of the forge' : isGithubCom(host) ? 'ghcr.io' : `containers.${host}`);
/** What a kind of project does differently on these forges (its deliver step). */
export function kindOverrides(kind, { host }) {
    const out = {};
    for (const [k, v] of Object.entries(sectionsOf('kinds.yml')))
        if (k.startsWith(`${kind}.`)) out[k.slice(kind.length + 1)] = v.replaceAll('@REGISTRY@', host || '');
    return out;
}
/** An action named owner/repo is looked for on another site by each forge: named by its whole address, it is the same everywhere. */
const UPLOAD = 'https://github.com/actions/upload-artifact@c6a3b2bd78b3985e4b2f15397fec357f0fd808de # v3.2.2-node20, the protocol these forges speak';
export const wholeUses = (text) => text
    .replace(/^(\s*(?:- )?uses: )actions\/upload-artifact@.*$/gm, `$1${UPLOAD}`)
    .replace(/^(\s*(?:- )?uses: )(?!\.\/|https?:|docker:)([\w.-]+\/[\w./-]+@)/gm, '$1https://github.com/$2');

/** The jobs of a workflow: [lines before the first job, [name, lines][]]. */
function split(text) {
    const lines = text.split('\n');
    const at = lines.indexOf('jobs:');
    const jobs = [];
    const head = lines.slice(0, at + 1);
    for (const l of lines.slice(at + 1)) {
        const m = /^ {2}([a-z][\w-]*):$/.exec(l);
        if (m) jobs.push([m[1], [l]]);
        else (jobs.length ? jobs[jobs.length - 1][1] : head).push(l);
    }
    return [head, jobs];
}
/** Replaces the step of that name by other lines; the text says when it is not there, so a change of the model cannot be missed. */
function replaceStep(lines, name, text) {
    const at = lines.findIndex((l) => l === `      - name: ${name}`);
    if (at < 0) throw new Error(`the pipeline model has no step “${name}” any more`);
    let end = at + 1;
    while (end < lines.length && !/^ {6}- /.test(lines[end]) && !/^ {0,5}\S/.test(lines[end])) end++;
    return [...lines.slice(0, at), ...text.split('\n'), ...lines.slice(end)];
}
/** Takes out a key of a job (or of the file) with everything under it. */
function dropKey(lines, key, indent) {
    const pad = ' '.repeat(indent);
    const out = [];
    for (let i = 0; i < lines.length; i++) {
        if (lines[i].startsWith(`${pad}${key}:`)) {
            while (i + 1 < lines.length && new RegExp(`^${pad} +\\S`).test(lines[i + 1])) i++;
            continue;
        }
        out.push(lines[i]);
    }
    return out;
}
/**
 * A deployment environment is a suffix: the secret X of `staging` is X__STAGING. As on GitHub, the one of the environment
 * wins and the one of the repository is used when it has none.
 */
export const SCOPE = (environment) => `__${String(environment).toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
function scoped(lines, env) {
    const suffix = (s) => `'${SCOPE(s).slice(2)}'`;
    const which = env.expression && env.names.reduce((x, n) => x.replaceAll(`'${n}'`, suffix(n)), env.expression);
    return lines.map((l) => l.replace(/\$\{\{[^}]*\}\}/g, (e) => {
        const out = e.replace(/\b(secrets|vars)\.([A-Z][A-Z0-9_]*)\b/g, (all, store, name) => {
            if (/^(CORRAL_|GITHUB_)/.test(name)) return all;
            const own = which ? `${store}[format('${name}__{0}', ${which})]` : `${store}.${name}${SCOPE(env.value)}`;
            return `(${own} || ${all})`;
        });
        // inside a text already between single quotes, a quote is doubled
        return /^\s*[\w-]+: '/.test(l) ? out.replaceAll("'", "''") : out;
    }));
}

/** A repair is proposed by the API of the forge: `gh` and `jq` are not on the machines of these forges. */
const REPAIR_PR = String.raw`# the pull request of the repairs: found or opened with the token of the job
pr=$(BRANCH="$branch" BASE="$base" node - 2>"$corral_d/pr.err" <<'CORRAL_PR'
(async () => {
  const { GITHUB_SERVER_URL: web, GITHUB_REPOSITORY: repo, GH_TOKEN, BRANCH: head, BASE: base } = process.env;
  const api = (p, o = {}) => fetch(web + '/api/v1/repos/' + repo + p, { ...o, headers: { authorization: 'token ' + GH_TOKEN, 'content-type': 'application/json' } });
  const open = await api('/pulls?state=open&limit=50');
  const old = open.ok ? (await open.json()).find((p) => p.head.ref === head && p.base.ref === base) : null;
  if (old) return console.log(old.html_url);
  const r = await api('/pulls', { method: 'POST', body: JSON.stringify({ base, head, title: 'fix: repairs of the pipeline on ' + base, body: 'The pipeline repaired what its checks found (format, lint, audit...) with the fix of each step in ci/ci.yml; each commit says which step and which files. Review and merge to apply them to ' + base + '.' }) });
  if (!r.ok) throw Error('HTTP ' + r.status);
  console.log((await r.json()).html_url);
})().catch((e) => { console.error(e.message); process.exit(1); });
CORRAL_PR
) || pr=""
if [ -n "$pr" ]; then
  echo "::notice title=$id::repair proposed: $pr"`.split('\n');
function repairs(lines) {
    const out = [];
    for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        const pad = /^ */.exec(l)[0];
        if (l.trim().startsWith('if [ -n "${GH_TOKEN:-}" ] && gh pr view')) {
            // up to the `else` of the same block
            while (lines[i + 1] !== `${pad}else`) i++;
            out.push(...REPAIR_PR.map((x) => (x ? pad + x : x)));
        }
        else out.push(l.replace(`$(jq -r .pull_request.head.repo.full_name "$GITHUB_EVENT_PATH")`, `$(node -p 'JSON.parse(require("fs").readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")).pull_request.head.repo.full_name')`)
            .replace('git config user.name "github-actions[bot]"', 'git config user.name "Corral pipeline"')
            .replace('git config user.email "41898282+github-actions[bot]@users.noreply.github.com"', 'git config user.email "release@corral.invalid"')
            .replace('not on GitHub Actions', 'not in a pipeline'));
    }
    return out;
}
/** npm and PyPI trust no pipeline of these forges: their sub-workflows get the secret of the token. */
const TOKENS = { 'npm-publish': 'NPM_TOKEN', 'pypi-publish': 'PYPI_TOKEN' };
const tokens = (lines) => lines.flatMap((l, i) => {
    const m = /^( +)uses: \.\/ci\/lib\/([\w-]+)$/.exec(l);
    const name = m && TOKENS[m[2]];
    if (!name) return [l];
    let j = i;
    while (!/^ {6}- /.test(lines[j - 1] ?? '      - ')) j--;
    const env = lines.slice(j - 1, i).some((x) => x === `${m[1]}env:`);
    const line = `${m[1]}  ${name}: \${{ secrets.${name} }}`;
    return env ? [line, l] : [`${m[1]}env:`, line, l];
});

/** The GitHub text of the model, for Gitea or Forgejo. `env`: the environment of the deliveries (deliverEnvironment). */
export function giteaPipeline(text, forge, { env }) {
    const steps = sectionsOf('steps.yml');
    let [head, jobs] = split(text);
    head = dropKey(head, 'permissions', 0);
    const out = [...head];
    for (let [name, lines] of jobs) {
        const advisory = lines.find((l) => l.startsWith('    continue-on-error: '))?.trim();
        for (const key of ['permissions', 'environment', 'continue-on-error']) lines = dropKey(lines, key, 4);
        if (name === 'release') lines = replaceStep(lines, 'commit the manifests, tag, and run the pipeline on the tag', steps.dispatch);
        if (name === 'integrity') lines = replaceStep(lines, 'already verified by its pull request', steps.prior);
        if (/^deliver/.test(name)) lines = scoped(tokens(replaceStep(lines, 'GitHub release', steps.release)), env);
        if (name === 'summary') lines = replaceStep(lines, 'what this run meant', steps.summary);
        if (name === 'pages') lines = [...lines.slice(0, lines.indexOf('    steps:')), ...steps.pages.split('\n'), ''];
        // these forges do not read `continue-on-error` on a job: each of its steps says it
        if (advisory) lines = lines.flatMap((l, i) => (/^ {6}- (name|uses|run): /.test(l) && !lines.slice(i + 1).find((x) => /^ {6}- |^ {8}continue-on-error: /.test(x))?.trim().startsWith('continue-on-error') ? [l, `        ${advisory}`] : [l]));
        out.push(...lines);
    }
    return wholeUses(repairs(out).join('\n'))
        .replaceAll('.github/workflows/release.yml', WORKFLOW_FILE[forge])
        // a pull request from a fork waits for the approval of a maintainer; there are no machines of the forge to send it to
        .replace(/^( {4}runs-on: )(?!.*CORRAL_TRAIN_RUNS_ON).*$/gm, `$1\${{ fromJSON(vars.CORRAL_RUNS_ON || '"${DEFAULT_RUNNER[forge]}"') }}`)
        .replace(/(vars\.CORRAL_TRAIN_RUNS_ON \|\| vars\.CORRAL_RUNS_ON \|\| )'"ubuntu-latest"'/, `$1'"${DEFAULT_RUNNER[forge]}"'`)
        .replaceAll('sends nothing to GitHub: no extra token permission, no results endpoint that can refuse it', 'sends nothing anywhere')
        .replaceAll('the tag and the GitHub release are the delivery', 'the tag and the release are the delivery');
}
/** The GitHub text of the model, for a GitHub Enterprise Server: `gh` only knows github.com unless it is told. */
export const enterprisePipeline = (text, host) => text
    .replace(/^( +)GH_TOKEN: \$\{\{ github\.token \}\}$/gm, `$&\n$1GH_ENTERPRISE_TOKEN: \${{ github.token }}\n$1GH_HOST: ${host}`);
