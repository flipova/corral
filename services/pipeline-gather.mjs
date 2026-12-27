/**
 * One job where there were four (`gather: true` in ci/ci.yml).
 *
 * The model cuts a pipeline into small jobs: integrity, verify, security, summary. On GitHub's machines each one gets a
 * machine at once. On a few runners of your own, each one goes back to the end of the queue of every repository: between
 * two of them the runner works for others, and a pipeline of three minutes takes ten. Gathered, what can follow on the
 * same machine does:
 *
 *   integrity   its steps open the first verify job (when that is one job: no matrix of versions, no parallel lanes)
 *   tracks      the verify job of a track that follows another one on one machine continues it (its setup is not done twice)
 *   security    its steps close the last verify job (same condition), after a clean checkout, as a job of its own has
 *   summary     its own job on a tag only: on a pull request the page of the run says the same
 *
 * What is lost, and why it is a choice: the security steps run in a job that may hold a wider token than theirs.
 * The deliveries keep their jobs: they have an environment, with its secrets and its approvals.
 */
const VERIFIED = "steps.prior.outputs.verified != 'true'";
const CHECKED = "(github.event_name == 'pull_request' && github.actor != 'dependabot[bot]') || startsWith(github.ref, 'refs/tags/')";

/** A job in parts: its first line, the blocks of its keys (4 spaces) in order, its steps. Comments stay with what follows. */
function parse(lines) {
    const job = { head: lines[0], keys: [], steps: [], tail: [] };
    let i = 1, notes = [];
    for (; i < lines.length; i++) {
        const m = /^ {4}([a-z-]+):/.exec(lines[i]);
        if (m && m[1] === 'steps') { i++; break; }
        if (m) { job.keys.push({ key: m[1], lines: [...notes, lines[i]] }); notes = []; }
        else if (/^ {4}#/.test(lines[i])) notes.push(lines[i]);
        else if (job.keys.length) job.keys.at(-1).lines.push(lines[i]);
    }
    for (; i < lines.length; i++) {
        if (/^ {6}- /.test(lines[i])) job.steps.push([...notes.splice(0), lines[i]]);
        else if (/^ {6}#/.test(lines[i])) notes.push(lines[i]);
        else if (/^ {0,4}\S/.test(lines[i]) || (lines[i] === '' && lines.slice(i).every((l) => l === '' || /^ {2}#/.test(l)))) { job.tail = lines.slice(i); break; }
        else if (job.steps.length) job.steps.at(-1).push(lines[i]);
    }
    if (notes.length && job.steps.length) job.steps.at(-1).push(...notes);
    return job;
}
const write = (j) => [j.head, ...j.keys.flatMap((k) => k.lines), '    steps:', ...j.steps.flat(), ...j.tail];
const get = (j, key) => j.keys.find((k) => k.key === key);
const set = (j, key, lines, after) => {
    const found = get(j, key);
    if (found) { found.lines = lines; return; }
    const at = j.keys.findIndex((k) => k.key === after);
    j.keys.splice(at < 0 ? j.keys.length : at + 1, 0, { key, lines });
};
const drop = (j, key) => { j.keys = j.keys.filter((k) => k.key !== key); };
const needsOf = (j) => { const m = /needs: \[?([^\]]*)\]?$/.exec(get(j, 'needs')?.lines.at(-1) ?? ''); return m ? m[1].split(',').map((x) => x.trim()).filter(Boolean) : []; };
const needsLine = (list) => [`    needs: ${list.length === 1 ? list[0] : `[${list.join(', ')}]`}`];
const expr = (text) => String(text).trim().replace(/^\$\{\{\s*([\s\S]*?)\s*\}\}$/, '$1');

/** Only one machine: no matrix, or a matrix whose every list has one value. */
const single = (j) => !(get(j, 'strategy')?.lines ?? []).some((l) => /^ {8}[a-z_-]+: \[.*,.*\]/.test(l) || /^ {8}(include|exclude):/.test(l)) && !get(j, 'container');

/** The step runs when `condition` holds too. */
function when(step, condition) {
    const at = step.findIndex((l) => /^ {6}- /.test(l));
    const own = step.findIndex((l) => /^ {8}if: /.test(l));
    const inline = /^ {6}- if: (.*)$/.exec(step[at]);
    if (inline) return step.map((l, i) => (i === at ? `      - if: \${{ (${expr(inline[1])}) && (${condition}) }}` : l));
    if (own >= 0) return step.map((l, i) => (i === own ? `        if: \${{ (${expr(/if: (.*)$/.exec(l)[1])}) && (${condition}) }}` : l));
    return [...step.slice(0, at + 1), `        if: \${{ ${condition} }}`, ...step.slice(at + 1)];
}
/** The permissions of both, the wider one winning. */
function permissions(a, b) {
    const read = (j) => Object.fromEntries((get(j, 'permissions')?.lines ?? []).map((l) => /^ {6}([a-z-]+): (\w+)/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
    const x = read(a), y = read(b);
    // a job without the block has the one of the workflow: contents: read
    const out = { contents: 'read', ...y, ...x };
    for (const k of Object.keys(out)) if (x[k] === 'write' || y[k] === 'write') out[k] = 'write';
    return ['    permissions:', ...Object.entries(out).map(([k, v]) => `      ${k}: ${v}`)];
}
const minutes = (j) => Number(/timeout-minutes: (\d+)/.exec(get(j, 'timeout-minutes')?.lines.at(-1) ?? '')?.[1] ?? 0);
const isCheckout = (step) => step.some((l) => /uses: actions\/checkout@/.test(l));

export function gather(text) {
    const lines = text.split('\n');
    const at = lines.indexOf('jobs:');
    const jobs = [];
    let notes = [];
    for (const l of lines.slice(at + 1)) {
        const m = /^ {2}([a-z][\w-]*):$/.exec(l);
        if (m) { jobs.push({ name: m[1], notes, raw: [l] }); notes = []; }
        else if (/^ {2}#/.test(l)) notes.push(l);
        else if (jobs.length) { jobs.at(-1).raw.push(...notes, l); notes = []; }
    }
    for (const j of jobs) j.job = parse(j.raw);
    const named = (n) => jobs.find((j) => j.name === n);
    const verifies = jobs.filter((j) => /^verify/.test(j.name));
    const integrity = named('integrity');
    const first = verifies.find((j) => needsOf(j.job).includes('integrity'));
    let opener = '';

    if (integrity && first && verifies.filter((j) => needsOf(j.job).includes('integrity')).length === 1 && single(first.job)) {
        opener = first.name;
        const v = first.job, o = integrity.job;
        const prior = o.steps.filter((s) => s.some((l) => l.includes('id: prior')));
        const checks = o.steps.filter((s) => !prior.includes(s) && !isCheckout(s));
        const start = v.steps.findIndex(isCheckout);
        // the steps of the checks are skipped on a tag its pull request verified; those of the integrity never are
        v.steps = [...prior, ...v.steps.slice(0, start + 1), ...checks, ...v.steps.slice(start + 1).map((s) => when(s, VERIFIED))];
        set(v, 'permissions', permissions(v, o), 'timeout-minutes');
        set(v, 'outputs', get(o, 'outputs').lines.filter((l) => !/^ {4}#/.test(l)), 'permissions');
        drop(v, 'needs');
        if (get(o, 'if')) set(v, 'if', get(o, 'if').lines, 'name'); else drop(v, 'if');
        jobs.splice(jobs.indexOf(integrity), 1);
        for (const j of jobs) {
            const list = needsOf(j.job);
            if (list.includes('integrity')) set(j.job, 'needs', needsLine([...new Set(list.map((n) => (n === 'integrity' ? opener : n)))]));
            for (const k of j.job.keys) k.lines = k.lines.map((l) => l.replaceAll('needs.integrity.', `needs.${opener}.`));
        }
        // the jobs that followed the first one were skipped with it on a verified tag: now they say so themselves
        for (const j of jobs) if (j !== first && (/^verify/.test(j.name) || j.name === 'security')) {
            const list = needsOf(j.job);
            if (!list.includes(opener)) set(j.job, 'needs', needsLine([opener, ...list]));
            const own = get(j.job, 'if')?.lines.at(-1).replace(/^ {4}if: /, '');
            const said = `needs.${opener}.outputs.verified != 'true'`;
            set(j.job, 'if', [`    if: \${{ ${own ? `(${expr(own)}) && ` : ''}${said} }}`], 'needs');
        }
    }

    // the tracks checked one after the other, each on one machine: the same job goes on. A step already done as it is
    // written (checkout, setup, install) is not done again: the files are there.
    const same = (step) => step.filter((l) => !/^ {6}#/.test(l) && !/^ {8}if: /.test(l)).join('\n');
    const setup = (step) => step.some((l) => /uses: (actions\/(checkout|setup-)|\.\/ci\/lib\/(git-auth|node-install|npm-update-scoped)\b)/.test(l));
    for (let i = 1; i < verifies.length;) {
        const before = verifies[i - 1], j = verifies[i];
        const needs = needsOf(j.job).filter((n) => n !== opener || n === before.name);
        if (!single(before.job) || !single(j.job) || needs.length !== 1 || needs[0] !== before.name) { i++; continue; }
        const done = new Set(before.job.steps.map(same));
        const track = j.name.replace(/^verify-/, '');
        const verified = !opener ? '' : opener === before.name ? VERIFIED : `needs.${opener}.outputs.verified != 'true'`;
        for (const step of j.job.steps) {
            if (setup(step) && done.has(same(step))) continue;
            const titled = step.map((l) => (/^ {6}- name: /.test(l) ? l.replace(/^( {6}- name: )("?)/, `$1$2${track} · `) : l));
            before.job.steps.push(verified ? when(titled, verified) : titled);
        }
        set(before.job, 'permissions', permissions(before.job, j.job), 'timeout-minutes');
        set(before.job, 'timeout-minutes', [`    timeout-minutes: ${minutes(before.job) + minutes(j.job)}`]);
        jobs.splice(jobs.indexOf(j), 1);
        verifies.splice(i, 1);
        for (const k of jobs) {
            const list = needsOf(k.job);
            if (list.includes(j.name)) set(k.job, 'needs', needsLine([...new Set(list.map((n) => (n === j.name ? before.name : n)))]));
            for (const x of k.job.keys) x.lines = x.lines.map((l) => l.replaceAll(`needs.${j.name}.`, `needs.${before.name}.`));
        }
    }

    const security = named('security');
    const last = verifies.at(-1);
    if (security && last && single(last.job) && needsOf(security.job).filter((n) => /^verify/.test(n)).every((n) => verifies.some((v) => v.name === n))) {
        const v = last.job;
        const verified = !opener ? '' : ` && ${opener === last.name ? VERIFIED : `needs.${opener}.outputs.verified != 'true'`}`;
        const condition = `(${CHECKED})${verified}`;
        // git-auth sent every address of the forge to the token of the dependencies, which may not read this repository: the
        // clean checkout reads it with the token of the job, as in a job of its own
        const authed = v.steps.some((s) => s.some((l) => l.includes('./ci/lib/git-auth')));
        const own = ['        env:', '          GIT_CONFIG_COUNT: "0"', '          GIT_CONFIG_GLOBAL: ${{ runner.temp }}/checkout-gitconfig'];
        v.steps.push(...security.job.steps.map((s) => when(authed && isCheckout(s) ? [...s, ...own] : s, condition)));
        set(v, 'permissions', permissions(v, security.job), 'timeout-minutes');
        set(v, 'timeout-minutes', [`    timeout-minutes: ${minutes(v) + minutes(security.job)}`]);
        jobs.splice(jobs.indexOf(security), 1);
        for (const j of jobs) {
            const list = needsOf(j.job);
            if (list.includes('security')) set(j.job, 'needs', needsLine([...new Set(list.map((n) => (n === 'security' ? last.name : n)))]));
        }
    }

    const summary = named('summary');
    if (summary) set(summary.job, 'if', ["    if: always() && startsWith(github.ref, 'refs/tags/')"]);
    return [...lines.slice(0, at + 1), ...jobs.flatMap((j) => [...j.notes, ...write(j.job)]), ...notes].join('\n').replace(/\n{3,}/g, '\n\n').replace(/\n*$/, '\n');
}
