export const LEVELS = ['read', 'write', 'admin'];
const rank = (l) => LEVELS.indexOf(l);
export const GH_PERMS = ['admin', 'maintain', 'write', 'triage', 'read'];
const GH_DEFAULT = { admin: 'admin', maintain: 'write', write: 'write', triage: 'read', read: 'read' };
/** `"github": true` → the role comes from what GitHub says about the token's owner on the repositories concerned. */
export const githubMode = (p) => Boolean(p?.github);
export const githubMap = (p) => ({ ...GH_DEFAULT, ...(typeof p?.github === 'object' ? p.github.map : {}) });
export function validate(p) {
    const errors = [];
    if (!p || typeof p !== 'object' || Array.isArray(p))
        return ['the policy must be a JSON object'];
    if (p.default !== undefined && !LEVELS.includes(p.default))
        errors.push(`"default" must be one of ${LEVELS.join(' | ')}`);
    const gh = githubMode(p);
    if (p.github !== undefined && typeof p.github !== 'boolean' && (typeof p.github !== 'object' || p.github === null || Array.isArray(p.github)))
        errors.push('"github" must be true or an object { "map": { "admin|maintain|write|triage|read": "admin|write|read" } }');
    for (const [k, v] of Object.entries(p.github?.map ?? {}))
        if (!GH_PERMS.includes(k) || !LEVELS.includes(String(v)))
            errors.push(`github.map.${k}: use ${GH_PERMS.join(' | ')} → ${LEVELS.join(' | ')}`);
    if (p.deny !== undefined && (!Array.isArray(p.deny) || p.deny.some((x) => typeof x !== 'string')))
        errors.push('"deny" must be a list of commands, e.g. ["repos migrate"]');
    if (p.require !== undefined && (typeof p.require !== 'object' || p.require === null || Object.values(p.require).some((v) => !LEVELS.includes(String(v)))))
        errors.push(`"require" maps a command to a level: { "repos migrate": "admin" }`);
    if (p.remote !== undefined && !LEVELS.includes(p.remote))
        errors.push(`"remote" must be one of ${LEVELS.join(' | ')}`);
    if (!p.roles && gh)
        p.roles = {};
    if (!p.roles || typeof p.roles !== 'object')
        errors.push('"roles" is required: { "admin": [...], "write": [...], "read": [...] } (or "github": true to use the GitHub roles)');
    else
        for (const [r, l] of Object.entries(p.roles)) {
            if (!LEVELS.includes(r))
                errors.push(`unknown role "${r}" (${LEVELS.join(' | ')})`);
            else if (!Array.isArray(l) || l.some((x) => typeof x !== 'string' || !x.trim()))
                errors.push(`roles.${r} must be a list of account names`);
        }
    const ap = p.approvals;
    if (ap !== undefined) {
        if (!Number.isInteger(ap.required) || ap.required < 0 || ap.required > 3)
            errors.push('approvals.required must be an integer from 0 to 3');
        if (ap.ttlMinutes !== undefined && (!Number.isInteger(ap.ttlMinutes) || ap.ttlMinutes < 1 || ap.ttlMinutes > 10080))
            errors.push('approvals.ttlMinutes must be an integer from 1 to 10080');
    }
    if (p.audit !== undefined) {
        if (!p.audit || typeof p.audit !== 'object' || Array.isArray(p.audit))
            errors.push('"audit" must be an object { "maxLines", "maxMB", "keep" }');
        else
            for (const k of Object.keys(p.audit))
                if (!['maxLines', 'maxMB', 'keep'].includes(k) || !(Number(p.audit[k]) > 0))
                    errors.push(`audit.${k}: maxLines, maxMB or keep, a positive number`);
    }
    if (!errors.length && !gh && !(p.roles.admin ?? []).length)
        errors.push('at least one account must have the admin role, or nobody could ever change anything');
    return errors;
}
export function explicitRole(login, policy) {
    const who = String(login ?? '').toLowerCase();
    let best = null;
    for (const r of LEVELS)
        if ((policy.roles?.[r] ?? []).some((x) => x.toLowerCase() === who) && (best === null || rank(best) < rank(r)))
            best = r;
    return best;
}
export function roleOf(login, policy) {
    const who = String(login ?? '').toLowerCase();
    let best = null;
    for (const r of LEVELS)
        if ((policy.roles?.[r] ?? []).some((x) => x.toLowerCase() === who) && (best === null || rank(r) > rank(best)))
            best = r;
    return best ?? policy.default ?? 'read';
}
export const approvalSettings = (policy) => ({ required: policy.approvals?.required ?? 0, ttlMinutes: policy.approvals?.ttlMinutes ?? 60 });
