const IMAGE = /^[A-Za-z0-9][A-Za-z0-9._\/:@-]{0,199}$/;
const NAME = /^[a-z][a-z0-9_-]{0,30}$/;
const VAR = /^[A-Z_][A-Z0-9_]*$/;
const UNSAFE = /\$\{\{[^}]*(github\.event|github\.head_ref|inputs\.|github\.actor)/;
export const JOB_IMAGES = ['verify', 'deliver'];
const isJob = (j) => JOB_IMAGES.includes(j);
export const MAX_SERVICES = 5;
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
function parseVars(v, where, problems) {
    if (!isMap(v)) {
        problems.push(`${where}: a mapping NAME: value`);
        return null;
    }
    const out = {};
    for (const [k, x] of Object.entries(v)) {
        if (!VAR.test(k))
            problems.push(`${where}.${k}: NAME in capitals`);
        else if (typeof x !== 'string' && typeof x !== 'number' && typeof x !== 'boolean')
            problems.push(`${where}.${k}: a single-line value`);
        else if (/\n/.test(String(x)))
            problems.push(`${where}.${k}: single-line values only`);
        else if (UNSAFE.test(String(x)))
            problems.push(`${where}.${k}: an untrusted GitHub expression (event data, branch name, actor) is refused`);
        else
            out[k] = String(x);
    }
    return out;
}
/** { image?: { verify?, deliver? }, env?, services? } from the parsed YAML document; problems are pushed to `problems`. */
export function parseEnvironment(doc, problems) {
    const out = {};
    if (doc.image !== undefined) {
        const raw = typeof doc.image === 'string' ? { verify: doc.image } : doc.image;
        if (!isMap(raw))
            problems.push('"image" must be an image reference, or a mapping { verify, deliver }');
        else {
            const image = {};
            for (const [job, ref] of Object.entries(raw)) {
                if (!isJob(job))
                    problems.push(`image.${job}: unknown job (${JOB_IMAGES.join(', ')}); the security job runs the sub-workflows on the runner`);
                else if (typeof ref !== 'string' || !IMAGE.test(ref))
                    problems.push(`image${typeof doc.image === 'string' ? '' : `.${job}`}: a container image reference, like maven:3.9-eclipse-temurin-21 (no spaces)`);
                else
                    image[job] = ref;
            }
            if (Object.keys(image).length)
                out.image = image;
        }
    }
    if (doc.env !== undefined) {
        const e = parseVars(doc.env, '"env"', problems);
        if (e && Object.keys(e).length)
            out.env = e;
    }
    if (doc.services !== undefined) {
        if (!isMap(doc.services))
            problems.push('"services" must be a mapping name → { image, env?, ports? }');
        else if (Object.keys(doc.services).length > MAX_SERVICES)
            problems.push(`"services": at most ${MAX_SERVICES}`);
        else {
            const services = {};
            for (const [name, s] of Object.entries(doc.services)) {
                const w = `services.${name}`;
                if (!NAME.test(name)) {
                    problems.push(`${w}: a lowercase name (letters, digits, - and _)`);
                    continue;
                }
                if (!isMap(s)) {
                    problems.push(`${w}: a mapping { image, env?, ports? }`);
                    continue;
                }
                for (const k of Object.keys(s))
                    if (!['image', 'env', 'ports'].includes(k))
                        problems.push(`${w}.${k}: unknown key (image, env, ports)`);
                if (typeof s.image !== 'string' || !IMAGE.test(s.image)) {
                    problems.push(`${w}.image: a container image reference`);
                    continue;
                }
                const svc = { image: s.image };
                if (s.env !== undefined) {
                    const e = parseVars(s.env, `${w}.env`, problems);
                    if (e && Object.keys(e).length)
                        svc.env = e;
                }
                if (s.ports !== undefined) {
                    if (!Array.isArray(s.ports) || s.ports.length > 5 || s.ports.some((p) => typeof p !== 'number' || !Number.isInteger(p) || p < 1 || p > 65535))
                        problems.push(`${w}.ports: a list of up to 5 port numbers`);
                    else
                        svc.ports = s.ports;
                }
                services[name] = svc;
            }
            if (Object.keys(services).length)
                out.services = services;
        }
    }
    return out;
}
const q = (s) => (/^[A-Za-z0-9_./=+-][A-Za-z0-9_./@=+,%:-]*$/.test(s) && !/^(true|false|null|yes|no|~|\d+(\.\d+)?)$/i.test(s) ? s : JSON.stringify(s));
/** The lines of the three keys in ci/ci.yml (top level, two-space indent). */
export function writeEnvironment({ image, env, services } = {}) {
    const out = [];
    if (image && Object.keys(image).length) {
        if (Object.keys(image).length === 1 && image.verify)
            out.push(`image: ${q(image.verify)}`);
        else {
            out.push('image:');
            for (const j of JOB_IMAGES)
                if (image[j])
                    out.push(`  ${j}: ${q(image[j])}`);
        }
    }
    if (env && Object.keys(env).length) {
        out.push('env:');
        for (const [k, v] of Object.entries(env))
            out.push(`  ${k}: ${q(v)}`);
    }
    if (services && Object.keys(services).length) {
        out.push('services:');
        for (const [name, s] of Object.entries(services)) {
            out.push(`  ${name}:`, `    image: ${q(s.image)}`);
            if (s.env) {
                out.push('    env:');
                for (const [k, v] of Object.entries(s.env))
                    out.push(`      ${k}: ${q(v)}`);
            }
            if (s.ports)
                out.push(`    ports: [${s.ports.join(', ')}]`);
        }
    }
    return out;
}
// --- GitHub: lines of the verify and deliver jobs (4-space indent) ---------------------------------------------------------------------
export function githubJobBlock(top, job) {
    const lines = [];
    const img = top?.image?.[job];
    if (img)
        lines.push(`    container: ${q(img)}`);
    if (top?.env) {
        lines.push('    env:');
        for (const [k, v] of Object.entries(top.env))
            lines.push(`      ${k}: ${JSON.stringify(v)}`);
    }
    if (job === 'verify' && top?.services) {
        lines.push('    services:');
        for (const [name, s] of Object.entries(top.services)) {
            lines.push(`      ${name}:`, `        image: ${q(s.image)}`);
            if (s.env) {
                lines.push('        env:');
                for (const [k, v] of Object.entries(s.env))
                    lines.push(`          ${k}: ${JSON.stringify(v)}`);
            }
            if (s.ports) {
                lines.push('        ports:');
                for (const p of s.ports)
                    lines.push(`          - "${p}:${p}"`);
            }
        }
    }
    return lines.join('\n');
}
// --- GitLab: the job's own keys (2-space indent) ---------------------------------------------------------------------------------------
export function gitlabJobBlock(top, job) {
    const lines = [];
    if (top?.env) {
        lines.push('  variables:');
        for (const [k, v] of Object.entries(top.env))
            lines.push(`    ${k}: ${JSON.stringify(v)}`);
    }
    if (job === 'verify' && top?.services) {
        lines.push('  services:');
        for (const [name, s] of Object.entries(top.services)) {
            lines.push(`    - name: ${q(s.image)}`, `      alias: ${name}`);
            if (s.env) {
                lines.push('      variables:');
                for (const [k, v] of Object.entries(s.env))
                    lines.push(`        ${k}: ${JSON.stringify(v)}`);
            }
        }
    }
    return lines.join('\n');
}
