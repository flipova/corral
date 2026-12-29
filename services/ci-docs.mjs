/**
 * ci/CI.md: the pipeline of a repository, in words and as a graph, written with the pipeline (same command, same plan).
 *   1. the contract of Corral in general: the format, the steps, the sub-workflows, the variables that steer a run;
 *   2. this repository: what its ci/ci.yml does, step by step, with what it needs (secrets, variables) and where it delivers;
 *   3. the graph of its pipeline: the jobs in the order GitHub runs them, their steps, what waits for what.
 * Everything comes from the data the parser and the generator use, so the document cannot say something else than the
 * pipeline does. No date and no version of Corral in it: it only changes when the contract or the registry does.
 */
import { CHANNELS, CONTRACT_FILE, STEPS, contractSchema, deliverEnvironment, legsOf, trackNames } from './ci-contract.mjs';
import { catalog, libMeta, libsUsed } from './ci-lib.mjs';
import { scriptCommand } from './ci/steps.mjs';

export const DOCS_FILE = 'ci/CI.md';
const HEAD = '<!-- corral-ci-docs: written by Corral from ci/ci.yml, with the pipeline. Do not edit it: edit ci/ci.yml. -->';
const META = Object.fromEntries(STEPS.map((s) => [s.id, s]));
const ORDER = STEPS.map((s) => s.id);
const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim() || '-';
// outside of `code`, a <name> would be read as an HTML tag and vanish
const cell = (s) => flat(s).split('`').map((x, i) => (i % 2 ? x : x.replace(/</g, '&lt;'))).join('`');
const code = (s) => (String(s).trim() ? `\`${flat(String(s).replace(/`/g, 'ˋ'))}\`` : '-');
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => ' --- |').join('')}`, ...rows.map((r) => `| ${r.join(' | ')} |`)];
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const lib = (s) => (s?.use ? String(s.use).replace(/^ci\/lib\//, '') : '');
const active = (s) => !!s && s.skip === undefined;

/** The comments of ci/ci.yml written right above a key: { 'tracks.web.steps.install': 'text' }. */
export function commentsOf(text) {
  const out = {};
  const path = [];
  let pending = [];
  let scalar = -1;
  for (const line of String(text || '').replace(/\r\n/g, '\n').split('\n')) {
    const indent = /^ */.exec(line)[0].length;
    if (scalar >= 0) { if (!line.trim() || indent > scalar) continue; scalar = -1; }
    const c = /^ *#\s?(.*)$/.exec(line);
    if (c) { pending.push(c[1]); continue; }
    const k = /^ *(?:"([^"]+)"|([\w-]+)):(.*)$/.exec(line);
    if (!k) { if (!line.trim()) pending = []; continue; }
    while (path.length && path[path.length - 1].indent >= indent) path.pop();
    path.push({ indent, key: k[1] ?? k[2] });
    if (pending.length && indent > 0) out[path.map((x) => x.key).join('.')] = pending.join(' ').replace(/\s+/g, ' ').trim();
    pending = [];
    if (/^\s*[|>][+-]?\d*\s*(#.*)?$/.test(k[3])) scalar = indent;
  }
  return out;
}

/**
 * The jobs the generated pipeline runs, in its order: [{ id, title, stage, needs, when, steps: [[id, step]], track, lane }].
 * integrity, then the checks of every track one after the other (their lanes side by side), then the security job, then the
 * deliveries in the same order; the documentation is built beside, and published after the last delivery.
 */
export function pipelineJobs(contract) {
  const stages = contract.stages?.length ? contract.stages : [{ name: 'main', steps: contract.steps || {}, lanes: contract.tracks }];
  const many = stages.length > 1;
  const sorted = (steps) => Object.entries(steps || {}).filter(([, s]) => s && typeof s === 'object').sort(([a], [b]) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99));
  const legs = stages.map((st) => (st.lanes && Object.keys(st.lanes).length ? Object.entries(st.lanes).map(([lane, l]) => ({ lane, steps: { ...st.steps, ...l.steps } })) : [{ lane: null, steps: st.steps }]));
  const name = (st, lane) => [many ? st.name : '', lane].filter(Boolean).join(' · ');
  const id = (...parts) => parts.filter(Boolean).join('_').replace(/[^\w]/g, '_');
  const jobs = [{ id: 'integrity', title: 'model integrity', stage: 'integrity', needs: [], when: 'every run', steps: [], what: 'release.yml is the one generated from ci/ci.yml' }];
  let before = ['integrity'];
  const verifies = [];
  stages.forEach((st, i) => {
    const ids = legs[i].map(({ lane, steps }) => {
      const j = { id: id('verify', many && st.name, lane), title: ['verify', name(st, lane)].filter(Boolean).join(' · '), stage: 'verify', needs: before, when: 'pull request, tag, manual run', track: st.name, lane, steps: sorted(steps).filter(([k]) => (META[k]?.stage || 'verify') === 'verify') };
      jobs.push(j); return j.id;
    });
    verifies.push(...ids); before = ids;
  });
  const security = sorted(stages[0].steps).filter(([k]) => META[k]?.stage === 'security');
  const secured = security.some(([, s]) => active(s));
  if (security.length) jobs.push({ id: 'security', title: 'security', stage: 'security', needs: many ? verifies : before, when: 'pull request (not of Dependabot), tag', steps: security, idle: !secured });
  before = [...verifies, ...(secured ? ['security'] : [])];
  stages.forEach((st, i) => {
    before = legs[i].map(({ lane, steps }) => {
      const j = { id: id('deliver', many && st.name, lane), title: ['deliver', name(st, lane)].filter(Boolean).join(' · '), stage: 'deliver', needs: before, when: 'tag', track: st.name, lane, steps: [...(active(steps.protect) ? [['protect', steps.protect]] : []), ...(steps.deliver ? [['deliver', steps.deliver]] : [])] };
      jobs.push(j); return j.id;
    });
  });
  if (active(stages[0].steps?.docs)) {
    jobs.push({ id: 'docs', title: 'documentation site', stage: 'docs', needs: ['integrity'], when: 'pull request, tag', steps: [['docs', stages[0].steps.docs]] });
    jobs.push({ id: 'pages', title: 'publish the documentation', stage: 'docs', needs: ['docs', ...before], when: 'tag', steps: [], what: 'GitHub Pages' });
  }
  if (active(stages[0].steps?.train)) jobs.push({ id: 'train', title: 'train a model', stage: 'train', needs: verifies, when: 'manual run with a model', steps: [['train', stages[0].steps.train]] });
  return jobs;
}

/** The same jobs as a Mermaid flowchart (GitHub, GitLab and VS Code draw it). */
export function pipelineMermaid(contract) {
  const jobs = pipelineJobs(contract).filter((j) => !j.idle);
  const text = (s) => String(s).replace(/"/g, '#quot;').replace(/[<>]/g, ' ').replace(/[\r\n]+/g, ' ');
  const out = ['flowchart TB', '  start(["push of a tag · pull request · manual run"])'];
  const classes = { verify: [], security: [], deliver: [], docs: [], train: [], integrity: [], skip: [], advisory: [] };
  for (const j of jobs) {
    out.push(`  subgraph ${j.id}["${text(j.title)}${j.when === 'tag' ? ' (tag only)' : ''}"]`, '    direction LR');
    const steps = j.steps.length ? j.steps : [['_', { note: j.what || 'nothing declared' }]];
    const ids = steps.map(([k, s], i) => {
      const n = `${j.id}_${k.replace(/\W/g, '_')}_${i}`;
      const how = s.note ?? (s.skip !== undefined ? 'skipped' : s.use !== undefined ? lib(s) : s.script !== undefined ? s.script : 'command');
      const label = k === '_' ? text(how.length > 60 ? `${how.slice(0, 57)}…` : how) : `<b>${text(k)}</b><br/>${text(how)}`;
      out.push(`    ${n}["${label}"]`);
      classes[s.skip !== undefined ? 'skip' : (s.blocking ?? META[k]?.blocking ?? true) === false ? 'advisory' : j.stage].push(n);
      return n;
    });
    if (ids.length > 1) out.push(`    ${ids.join(' --> ')}`);
    out.push('  end');
  }
  out.push('  done(["GitHub release"])', '  start --> integrity');
  const by = new Map(jobs.map((j) => [j.id, j]));
  // a job that waits for another through a third one needs no arrow of its own
  const above = (id) => (by.get(id)?.needs || []).flatMap((n) => [n, ...above(n)]);
  for (const j of jobs) { const far = new Set(j.needs.flatMap(above)); for (const n of j.needs) if (by.has(n) && !far.has(n)) out.push(`  ${n} --> ${j.id}`); }
  const last = jobs.filter((j) => j.stage === 'deliver' && !jobs.some((x) => x.stage === 'deliver' && x.needs.includes(j.id)));
  for (const j of last) out.push(`  ${j.id} --> done`);
  const color = { integrity: 'fill:#eef0f4,stroke:#8a8fa3,color:#1f2333', verify: 'fill:#e6edff,stroke:#4a63d8,color:#17205c', security: 'fill:#fff0dc,stroke:#c77d1a,color:#4d2f05', deliver: 'fill:#dff5e6,stroke:#2f9a5a,color:#0d3d21', docs: 'fill:#f1e6ff,stroke:#8453c9,color:#331657', train: 'fill:#e0f5f5,stroke:#1f8a8a,color:#0b3a3a', skip: 'fill:#f7f7f8,stroke:#b5b8c2,color:#70747f,stroke-dasharray:4 3', advisory: 'fill:#ffffff,stroke:#4a63d8,color:#17205c,stroke-dasharray:4 3' };
  for (const [k, ids] of Object.entries(classes)) if (ids.length) out.push(`  classDef ${k} ${color[k]}`, `  class ${ids.join(',')} ${k}`);
  return out.join('\n');
}

/** Every secret and variable of the forge the contract reads: [{ kind, name, where: [text] }]. */
export function contractNeeds(contract) {
  const found = new Map();
  const visit = (value, where) => {
    if (typeof value === 'string') for (const m of value.matchAll(/\b(secrets|vars)\.([A-Za-z_][A-Za-z0-9_]*)/g)) { const k = `${m[1]}.${m[2]}`; if (!found.has(k)) found.set(k, { kind: m[1], name: m[2], where: new Set() }); found.get(k).where.add(where); } else if (value && typeof value === 'object') for (const v of Object.values(value)) visit(v, where);
  };
  for (const j of pipelineJobs(contract)) for (const [k, s] of j.steps) visit(s, `${j.title}: ${k}`);
  visit({ env: contract.env, services: contract.services, image: contract.image }, 'every job');
  return [...found.values()].map((x) => ({ ...x, where: [...x.where] })).sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
}

const VARIABLES = [
  ['CORRAL_RUNS_ON', 'variable', 'The runners of every job, as JSON: `["self-hosted","corral"]`. Not set: GitHub’s machines. A pull request from a fork always runs on GitHub’s machines. The plugin *CI runners* sets it.'],
  ['CORRAL_TRAIN_RUNS_ON', 'variable', 'The runner of the step `train` alone, as JSON: a machine with a graphics card. Not set: the one of the other jobs.'],
  ['CORRAL_KEEP_VERSIONS', 'variable', '`true`: the `update` step leaves the versions of the lock file (pass it to `keep`).'],
  ['CORRAL_UPDATE_TAGS', 'variable', 'Rules of the `update` step without editing the contract, when the contract passes it to `tags`: `@scope/lib=rc`.'],
  ['CORRAL_REVERIFY_TAGS', 'variable', '`true`: a tag runs the checks again even when its pull request passed them on the same files.'],
  ['CORRAL_APPLY_FIXES', 'variable', '`false`: a step repaired by its `fix` stays repaired in the runner only, no pull request is opened.'],
  ['CORRAL_ENV_STORE', 'environment of your own runner', 'The folder where the installed environments are kept, shared by the runners of the computer. Not set: beside the work folders of the runner.'],
  ['CORRAL_PACKAGES_TOKEN', 'secret', 'A token with `read:packages`, for the private packages of the organization.'],
];
const MESSAGES = [
  ['[skip ci]', 'GitHub starts nothing.'],
  ['[keep versions]', 'the `update` step leaves the versions of the lock file.'],
  ['[fresh install]', 'the installed environment is not put back: everything is installed from nothing.'],
];

function general(L, forge) {
  const s = contractSchema();
  const libs = catalog().filter((l) => (l.forges || []).includes(forge));
  L.push('## Part 1 · How the pipelines of Corral work', '',
    'The pipeline file (`.github/workflows/release.yml`, or `.gitlab-ci.yml`) is **the same skeleton in every repository**. What belongs to a project lives in two places:', '',
    `- **\`${CONTRACT_FILE}\`**, the *contract*: one entry per step (install, lint, test, deliver…), each a command, a script, a sub-workflow or an explicit skip;`,
    '- **`ci/lib/<name>/`**, the *sub-workflows*: small actions copied from the registry of Corral into the repository. A tag always runs the sub-workflows of its own commit, and a third-party action is named in one place, pinned by commit SHA.', '',
    'The pipeline is **generated** from the contract and carries its fingerprint. After an edit of the contract, generate the pipeline again (Corral › the repository › Pipelines › *Workflow preview*) and commit both; the job `model integrity` fails when they disagree and says which one moved.', '',
    '### The life of a run', '',
    ...table(['Event', 'What runs'], [
      ['pull request', 'integrity, the checks of every track, the security job (not for Dependabot), the build of the documentation. Nothing is published.'],
      ['*Run workflow* with a new version', 'the next version is computed from the tags, written into the manifests, committed and tagged; the pipeline then starts on the tag'],
      ['tag', 'the same checks (skipped when the pull request already passed them on the very same files), then the deliveries, then the GitHub release with its files and `SHA256SUMS`'],
      ['*Run workflow*, checks only', 'as a pull request'],
      ['*Run workflow* with the name of a model', 'the checks, then the step `train` alone: on a runner, a server, Google Colab or Kaggle'],
    ]), '',
    'A tag says its channel: `-alpha.N`, `-beta.N`, `-rc.N` are prereleases, anything else is `latest`. The deliveries receive `RELEASE_VERSION`, `RELEASE_CHANNEL` and `RELEASE_TAG`.', '',
    '### The contract', '', '```yaml', s.example.trimEnd(), '```', '',
    ...table(['Key', 'Required', 'Value', 'Meaning'], s.top.map((k) => [code(k.key), k.required ? 'yes' : 'no', cell(k.value), cell(k.what)])), '',
    '#### A step', '', 'One of **run | script | use | skip**, plus optional keys.', '',
    ...table(['Mode', 'Value', 'Goes with', 'What it does'], s.modes.map((m) => [code(m.key), cell(m.value), (m.extra || []).map(code).join(', ') || '-', cell(m.what)])), '',
    ...table(['Key', 'Value', 'Meaning'], s.keys.filter((k) => !k.key.includes('|')).map((k) => [code(k.key), cell(k.value), cell(k.what)])), '',
    '#### The steps', '', 'They run in this order. An **optional** step exists only when a project declares it.', '',
    ...table(['Step', 'Job', 'Kind', 'What it does', 'Blocking', 'Sub-workflows'], STEPS.map((x) => [code(x.id), x.stage, x.optional ? 'optional' : 'standard', cell(x.label), x.blocking ? 'yes' : 'no', libs.filter((l) => l.step === x.id).map((l) => code(l.id)).join(', ') || '-'])), '',
    '#### Rules', '', ...s.rules.map((r) => `- ${cell(r)}`), '',
    '### Installed environments and versions', '',
    '`node-install` keeps the installed environment. Same lock file, same `package.json`, same Node.js: the `node_modules` of the last time are put back in seconds and npm is not run. Something changed: the last environment is put back and npm installs only the difference. A tag only accepts the very same installation. On your own runner the environments stay on its disk; on GitHub’s machines they go through the cache of the repository.', '',
    '`npm-update-scoped` then brings the packages of the ecosystem to the version of the **release channel**:', '',
    ...table(['Run', 'Takes the highest of'], [['tag `-alpha`', '`alpha`, `beta`, `rc`, `latest`'], ['tag `-beta`', '`beta`, `rc`, `latest`'], ['tag `-rc`', '`rc`, `latest`'], ['stable tag, branch, pull request', '`latest` (another channel per branch with `branches: "dev=beta"`)']]), '',
    'One package can be aimed at something else with `tags`, the last rule that matches winning:', '',
    ...table(['Rule', 'Effect'], [['`@scope/lib=rc`', 'the dist-tag `rc`, exactly, in every run'], ['`@scope/lib=rc+`', 'the highest of `rc` and `latest`, in every run'], ['`@scope/lib:latest=latest`', 'only in stable runs'], ['`@scope/*:alpha=beta+`', 'every package of the scope, in alpha runs'], ['`@scope/lib=1.4.2`', 'that version'], ['`@scope/lib=keep`', 'the version of the lock file']]), '',
    '### What steers a run without editing anything', '',
    ...table(['Name', 'Where', 'Effect'], VARIABLES.map(([a, b, c]) => [code(a), b, cell(c)])), '',
    'In the last commit message, or in the title of the pull request:', '', ...MESSAGES.map(([a, b]) => `- \`${a}\`: ${b}`), '',
    '### The registry of sub-workflows', '',
    `${libs.length} sub-workflows. A copy in \`ci/lib/\` starts with \`# corral-ci-lib <name> v<version> sha256:…\`: without that line it is your own and is never touched; with it and unchanged, it follows the registry when the pipeline is generated; edited by hand, it is kept and reported.`, '',
    ...table(['Name', 'Step', 'Forges', 'What it does'], libs.map((l) => [code(l.id), code(l.step), (l.forges || []).join(', '), cell(l.title)])), '');
  for (const l of libs) L.push('<details>', `<summary><code>${l.id}</code> · ${cell(l.title)}</summary>`, '', ...libCard(l), '</details>', '');
}
function libCard(l) {
  const ins = Object.entries(l.inputs || {});
  return [cell(l.description || ''), '', ...(l.needs ? [`Needs: ${cell(l.needs)}.`, ''] : []), ...((l.thirdParty || []).length ? [`Third-party actions, pinned: ${l.thirdParty.map(code).join(', ')}.`, ''] : []), ...((l.permissions || []).length ? [`Permissions asked for its job: ${l.permissions.map(code).join(', ')}.`, ''] : []), ...(ins.length ? [...table(['Input', 'Meaning'], ins.map(([k, v]) => [code(k), cell(v)])), ''] : [])];
}

const runs = (s) => (s.skip !== undefined ? `skipped: ${cell(s.skip)}` : s.use !== undefined ? `sub-workflow ${code(lib(s))}` : s.script !== undefined ? code(scriptCommand(s)) : String(s.run).trim().includes('\n') ? 'commands below' : code(s.run));
function specific(L, contract, { repo, kind, own = {} }) {
  const comments = commentsOf(contract.text);
  const stages = contract.stages?.length ? contract.stages : [{ name: 'main', steps: contract.steps, lanes: contract.tracks }];
  const all = legsOf(contract);
  const used = libsUsed(contract);
  const env = deliverEnvironment(contract);
  L.push(`## Part 2 · The pipeline of ${repo}`, '',
    ...table(['', ''], [
      ['Kind', `${code(contract.kind || kind)} (${contract.kind ? 'declared by the contract' : 'detected from the files'})`],
      ...(contract.companions ? [['Beside it', Object.entries(contract.companions).map(([f, why]) => `\`${f}\`: ${why}`).join('<br>')]] : []),
      ...(contract.gather ? [['Jobs', 'gathered (`gather: true`): the integrity opens the first verify job, the tracks checked one after the other share it, the security steps close it; the summary has its job on a tag only']] : []),
      ...(contract.runtimes ? [['Runtimes', contract.runtimes.map(code).join(', ')]] : []),
      ...(contract.image ? [['Image', code(JSON.stringify(contract.image))]] : []),
      ['Tracks, in order', stages.map((st) => code(st.name) + (st.lanes && Object.keys(st.lanes).length ? ` (${Object.keys(st.lanes).map(code).join(', ')} side by side)` : '')).join(' → ')],
      ['Steps', plural(all.reduce((n, c) => n + Object.values(c.steps).filter(active).length, 0), 'active step')],
      ['Sub-workflows', used.map(code).join(', ') || 'none'],
      ...(contract.dependencies ? [['Dependency updates', `through the branch ${code(contract.dependencies.branch)}`]] : []),
    ]), '',
    '### Where it delivers', '',
    ...table(['Tag', 'GitHub environment', 'Deliveries'], CHANNELS.map((ch) => [ch === 'latest' ? '`X.Y.Z`' : `\`X.Y.Z-${ch}.N\``, code(contract.environments?.[ch] ?? contract.environments?.latest ?? env.names[0]), all.map((c) => c.steps.deliver).filter(active).map((d) => (d.use ? code(lib(d)) : 'a command of the project')).filter((x, i, a) => a.indexOf(x) === i).join(', ') || 'none: the tag and the GitHub release are the delivery'])), '');
  const needs = contractNeeds(contract);
  L.push('### What it reads', '');
  if (needs.length) L.push(...table(['Name', 'Kind', 'Used by'], needs.map((n) => [code(n.name), n.kind === 'secrets' ? 'secret' : 'variable', cell(n.where.join('; '))])), '', 'Secrets and variables are set on the forge (organization, repository or environment), from the vault of Corral. One that is missing reads as an empty text.', '');
  else L.push('No secret and no variable of the forge.', '');
  if (contract.env) L.push('Environment of every job:', '', ...table(['Name', 'Value'], Object.entries(contract.env).map(([k, v]) => [code(k), code(v)])), '');
  if (contract.services) L.push('Services beside the checks:', '', ...table(['Name', 'Image'], Object.entries(contract.services).map(([k, v]) => [code(k), code(v.image)])), '');
  L.push('### Step by step', '');
  const show = (steps, path, level) => {
    const list = Object.entries(steps || {}).sort(([a], [b]) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99));
    if (!list.length) { L.push('Nothing of its own.', ''); return; }
    L.push(...table(['Step', 'Runs', 'Blocks', 'Repairs itself'], list.map(([k, s]) => [code(k), runs(s), !active(s) ? '-' : (s.blocking ?? META[k]?.blocking ?? true) ? 'yes' : 'no, reported only', s.fix ? code(s.fix) : '-'])), '');
    for (const [k, s] of list) {
      const why = comments[`${path}.${k}`];
      const inner = Object.entries({ ...Object.fromEntries(Object.keys(s).filter((x) => ['run', 'use', 'script', 'skip', 'with', 'env'].includes(x)).map((x) => [x, comments[`${path}.${k}.${x}`]])) }).map(([, v]) => v).filter(Boolean);
      const inputs = active(s) && s.use ? { ...own[lib(s)], ...libMeta(lib(s))?.inputs } : {};
      const multi = String(s.run ?? '').trim().includes('\n');
      if (!why && !inner.length && !multi && !s.with && !s.env) continue;
      L.push(`${level} \`${k}\``, '');
      if (why) L.push(why, '');
      for (const t of inner) L.push(t, '');
      if (multi) L.push('```sh', String(s.run).trimEnd(), '```', '');
      if (s.use && s.with) L.push(...table(['Input', 'Value here', 'Meaning'], Object.entries(s.with).map(([a, v]) => [code(a), code(v), cell(inputs[a] || 'not described by the sub-workflow')])), '');
      if (s.env) L.push(...table(['Environment', 'Value'], Object.entries(s.env).map(([a, v]) => [code(a), code(v)])), '');
    }
  };
  stages.forEach((st, i) => {
    const base = `tracks.${st.name}`;
    const lanes = Object.entries(st.lanes || {});
    L.push(`#### Track \`${st.name}\`${stages.length > 1 ? ` (${i + 1} of ${stages.length})` : ''}`, '');
    if (comments[base]) L.push(comments[base], '');
    show(st.steps, `${base}.steps`, '#####');
    for (const [lane, l] of lanes) { L.push(`##### Lane \`${lane}\`: what differs from the track`, ''); if (comments[`${base}.parallel.${lane}`]) L.push(comments[`${base}.parallel.${lane}`], ''); show(l.steps, `${base}.parallel.${lane}.steps`, '######'); }
  });
}

/** What the document says of GitHub, said for the forge of the repository. */
const PUSH = ['CORRAL_PUSH_TOKEN', 'secret'];
const WORDS = {
  gitlab: {
    file: '.gitlab-ci.yml', pages: 'GitLab Pages', tokens: '',
    rows: { CORRAL_RUNS_ON: null, CORRAL_REVERIFY_TAGS: null, CORRAL_PUSH_TOKEN: [...PUSH, 'A project access token with `write_repository`: the job of a new version pushes its commit and its tag with it (the token of a job cannot), and a repaired step opens its merge request.'] },
    notes: ['Secrets and variables are both **CI/CD variables** (Settings › CI/CD), masked for the secrets, with the environment as their scope. `${{ secrets.X }}` and `${{ vars.X }}` of the contract read them.', 'The runners are the ones of the project, of the group or of the instance: a project runner must accept untagged jobs.', 'A tag runs the checks again: GitLab gives no way to skip them for a merge request that passed them.'],
  },
  gitea: {
    file: '.gitea/workflows/release.yml', pages: 'the branch `pages`', tokens: 'Gitea',
    rows: { CORRAL_RUNS_ON: ['CORRAL_RUNS_ON', 'variable', 'The label of the runners of every job, as JSON: `"ubuntu-latest"` (when it is not set) or `["self-hosted","corral"]`. A pull request from a fork waits for the approval of a maintainer.'] },
  },
};
WORDS.forgejo = { ...WORDS.gitea, file: '.forgejo/workflows/release.yml', tokens: 'Forgejo', rows: { CORRAL_RUNS_ON: ['CORRAL_RUNS_ON', 'variable', 'The label of the runners of every job, as JSON: `"docker"` (when it is not set), `"codeberg-medium"` on Codeberg… A pull request from a fork waits for the approval of a maintainer.'] } };
for (const w of [WORDS.gitea, WORDS.forgejo]) {
  w.rows.CORRAL_PUSH_TOKEN = [...PUSH, 'Optional: a token with write access to the repository. The tag of a new version is then pushed as its owner; without it the token of the job makes the tag and starts the pipeline on it.'];
  w.rows.CORRAL_PAGES_BRANCH = ['CORRAL_PAGES_BRANCH', 'variable', 'The branch the documentation site is pushed to (`pages`, the one Codeberg Pages serves).'];
  w.rows.CORRAL_REGISTRY = ['CORRAL_REGISTRY', 'variable', 'Another container registry than the one of the forge (`docker.io`…), with the secrets `REGISTRY_USER` and `REGISTRY_TOKEN`.'];
  w.notes = [`${w.tokens} has no deployment environments: the value of one is the name with the environment after it (\`NPM_TOKEN__STAGING\`, \`NPM_TOKEN__PRODUCTION\`), read first; the name alone is used for the environments that have none. The vault of Corral publishes them so.`,
    'npm and PyPI accept a publication without a token from github.com and gitlab.com only: the secrets `NPM_TOKEN` and `PYPI_TOKEN` are needed here.',
    'Third-party actions are named by their whole address (`https://github.com/…`), so the default site of the instance changes nothing.'];
}
function forForge(text, forge) {
  const w = WORDS[forge];
  if (!w) return text;
  const lines = text.split('\n');
  const row = ([a, b, c]) => `| ${code(a)} | ${b} | ${cell(c)} |`;
  const at = lines.findIndex((l) => l.startsWith('| `CORRAL_RUNS_ON` |'));
  let last = at;
  while (lines[last + 1]?.startsWith('| ')) last++;
  const kept = lines.slice(at, last + 1).filter((l) => !Object.keys(w.rows).some((k) => l.startsWith(`| \`${k}\` |`)));
  lines.splice(at, last + 1 - at, ...Object.values(w.rows).filter(Boolean).map(row), ...kept);
  const life = lines.indexOf('### The contract');
  lines.splice(life, 0, `### On ${{ gitlab: 'GitLab', gitea: 'Gitea', forgejo: 'Forgejo' }[forge]}`, '', ...w.notes.map((n) => `- ${n}`), '');
  return lines.join('\n')
    .replace('`.github/workflows/release.yml`, or `.gitlab-ci.yml`', `\`${w.file}\``)
    .replaceAll('GitHub Pages', w.pages).replaceAll('GitHub release', 'release').replaceAll('GitHub environment', 'environment')
    .replaceAll('the GitHub Packages npm registry (npm.pkg.github.com)', 'the npm registry of the forge').replaceAll('the GitHub Container Registry (ghcr.io)', 'the container registry of the forge').replaceAll('GitHub Packages', 'the packages of the forge')
    .replaceAll('GitHub starts nothing', 'the forge starts nothing').replaceAll('On GitHub’s machines', 'On a machine of the forge').replaceAll('on GitHub’s machines', 'on a machine of the forge')
    .replaceAll('*Run workflow*', forge === 'gitlab' ? '*New pipeline* with the variable `release`' : '*Run workflow*')
    .replaceAll(/pull request/g, forge === 'gitlab' ? 'merge request' : 'pull request');
}
/** The document. `contract` is a parsed ci/ci.yml; `kind` the kind detected when it declares none; `own` the inputs of the sub-workflows written by the project: { id: { input: description } }. */
export function renderCiDocs(contract, { repo = 'this repository', kind = 'generic', own = {}, forge = 'github' } = {}) {
  const L = [HEAD, `# The pipeline of ${repo}`, '',
    '- [Part 1 · How the pipelines of Corral work](#part-1--how-the-pipelines-of-corral-work)',
    `- [Part 2 · The pipeline of ${repo}](#part-2--the-pipeline-of-${repo.toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-')})`,
    '- [Part 3 · The graph](#part-3--the-graph)', ''];
  general(L, WORDS[forge] ? forge : 'github');
  specific(L, contract, { repo, kind, own });
  L.push('## Part 3 · The graph', '',
    'Every box is a job (one machine), its steps from left to right; an arrow means “waits for”. Dashed: skipped, or reported without stopping the pipeline.', '',
    '```mermaid', pipelineMermaid(contract), '```', '',
    'Blue: checks · orange: security · green: deliveries · purple: documentation.', '');
  return `${forForge(L.join('\n'), forge).replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}
/** missing | current | outdated (written by Corral, or by an earlier `corral ci docs`) | unmanaged (written by hand). */
export function inspectCiDocs(text, wanted) {
  if (text == null) return 'missing';
  const t = String(text).replace(/\r\n/g, '\n');
  return t === wanted ? 'current' : t.startsWith(HEAD.slice(0, 22)) || /^> Generated by `corral ci docs`/m.test(t.slice(0, 600)) ? 'outdated' : 'unmanaged';
}
