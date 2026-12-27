export const CONTRACT_FILE = 'ci/ci.yml';
export const CONTRACT_VERSION = 3;
/**
 * The earlier formats, still read (the pipeline each generates is unchanged) and rewritten by `corral upgrade` / `corral ci migrate`:
 * 1: steps only, the delivery could be left to the kind's default; 2: top-level steps plus `tracks` as parallel variants.
 * Version 3: `tracks` is the top level, ordered (they run one after the other), each with its `steps`; `parallel` inside a track.
 */
export const LEGACY_CONTRACT_VERSION = 1;
export const LEGACY_VERSIONS = [1, 2];
/** The kinds of project a contract can declare (`kind:`): the toolchain the jobs set up (node, python, go…), `generic` sets up nothing. */
export const KIND_IDS = ['node', 'python', 'rust', 'go', 'docker', 'generic'];
/** What a track that deploys nothing says (a clean, explicit no-op: the tag and the GitHub release are the delivery). */
export const NO_DELIVERY = 'not deployed: name a delivery sub-workflow to deploy (corral ci libs)';
/** The standard steps, in the order they run. `task` links a step to the ecosystem registry's proposal. */
export const STEPS = [
    // optional: read access to the private git dependencies (`corral ci add git-auth`), written right before every install
    { id: 'access', stage: 'verify', label: 'authenticate to the private git dependencies, before the install', blocking: true, optional: true },
    { id: 'install', stage: 'verify', task: 'install', label: 'install the dependencies', blocking: true },
    // optional: right after the install, chosen dependencies brought to their latest published version (`corral ci add npm-update-scoped`)
    { id: 'update', stage: 'verify', label: 'bring chosen dependencies to their latest published version (never blocks)', blocking: false, optional: true, proposeUse: 'ci/lib/npm-update-scoped' },
    { id: 'format', stage: 'verify', task: 'format', label: 'check the formatting', blocking: true },
    { id: 'lint', stage: 'verify', task: 'lint', label: 'lint', blocking: true },
    { id: 'workflows', stage: 'verify', label: 'the workflow files themselves are valid (actionlint)', blocking: true, optional: true },
    { id: 'typecheck', stage: 'verify', task: 'typecheck', label: 'type-check', blocking: true },
    { id: 'codegen', stage: 'verify', label: 'generated files are in step with their source (schema, types, clients)', blocking: true, optional: true },
    { id: 'test', stage: 'verify', task: 'test', label: 'run the tests', blocking: true },
    // optional steps: never proposed by `init`, only present when a project declares them (`corral ci add <name>`)
    { id: 'db', stage: 'verify', label: 'check the database (migrations, lint, tests)', blocking: true, optional: true },
    { id: 'build', stage: 'verify', task: 'build', label: 'build', blocking: true },
    // optional: makes the built code hard to read (obfuscation, no source maps); runs after the build, in the verify job (so a pull request proves the protected build works) and in the deliver job right before the publication
    { id: 'protect', stage: 'verify', label: 'protect the built code (obfuscation, no source maps), then prove it still works', blocking: true, optional: true, proposeUse: 'ci/lib/protect-js' },
    { id: 'audit', stage: 'verify', task: 'audit', label: 'audit the dependencies', blocking: false },
    // the security stage: its own job, which the delivery waits for. What each step proposes comes from the sub-workflow registry.
    { id: 'sast', stage: 'security', label: 'static analysis', blocking: true, proposeUse: 'ci/lib/semgrep' },
    { id: 'secrets', stage: 'security', label: 'secret scan', blocking: true, proposeUse: 'ci/lib/secrets' },
    { id: 'sbom', stage: 'security', label: 'software bill of materials', blocking: false },
    { id: 'codeql', stage: 'security', label: 'deep static analysis (data flow)', blocking: true, optional: true },
    { id: 'deps', stage: 'security', label: 'what a pull request changes in the dependencies (known vulnerabilities, licences)', blocking: true, optional: true },
    { id: 'vulns', stage: 'security', label: 'vulnerabilities, secrets and misconfigurations found in the files', blocking: true, optional: true },
    // no sub-workflow of the registry: a tool of your choice, in a sub-workflow or a command of your own
    { id: 'pentest', stage: 'security', label: 'penetration test (opt-in: a sub-workflow or a command of your own)', blocking: false, optional: true },
    // the delivery: replaces the model's default publication (npm publish --provenance --access public) when declared
    { id: 'deliver', stage: 'deliver', label: 'publish the package (replaces the model’s default publication)', blocking: true, optional: true },
    // the documentation site: built on every pull request and tag (its own job), published to GitHub Pages after the delivery of any tag, prereleases included
    { id: 'docs', stage: 'docs', label: 'build the documentation site (published to GitHub Pages after the delivery of a tag)', blocking: true, optional: true },
    // the training of a model: its own job, started by hand with the name of a model, never by a tag nor a pull request
    { id: 'train', stage: 'train', label: 'train a model and publish it (started by hand, on a runner, a server, Colab or Kaggle)', blocking: true, optional: true, proposeUse: 'ci/lib/model-train' },
];
export const STEP_IDS = STEPS.map((s) => s.id);
export const MODES = ['run', 'script', 'use', 'skip'];
/** The release channels a tag can have (alpha / beta / rc prereleases, latest for a stable version). */
export const CHANNELS = ['alpha', 'beta', 'rc', 'latest'];
/** The interpreter of a script, from its extension: any language the runner has. */
const INTERPRETERS = { '.sh': 'bash', '.bash': 'bash', '.mjs': 'node', '.js': 'node', '.cjs': 'node', '.py': 'python3', '.rb': 'ruby', '.ps1': 'pwsh -File', '.pl': 'perl' };
/** `python3 ci/scripts/x.py --fast` for `{ script: ci/scripts/x.py, args: --fast }`. */
export function scriptCommand(s) {
    const ext = /\.[^./]+$/.exec(s.script ?? '')?.[0]?.toLowerCase();
    return `${(ext && INTERPRETERS[ext]) ?? 'bash'} ${s.script}${s.args ? ` ${s.args}` : ''}`;
}
/** Untrusted GitHub expressions (event data, branch name, actor, inputs) must never be pasted into a command. */
export const UNSAFE = /\$\{\{[^}]*(github\.event|github\.head_ref|inputs\.|github\.actor)/;
