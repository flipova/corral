/**
 * docs-core: pure helpers of `corral docs` (no I/O, no corral imports → unit-testable).
 *
 *   1. redaction          redact() / findLeaks()
 *   2. mini-markdown      toHtml()
 *   3. block markers      parseDocument() / serialize() / moveBlock() / insertBlock() / removeBlock() …
 *
 * Marker format (unchanged, so existing documents keep working):
 *   <!-- corral:section:start id=".." type=".." [locked="true"] [title=".."] [level=".."] order="N" after=".." -->
 *   <!-- corral:section:end id=".." -->
 *   <!-- corral:schema:start id=".." ref=".." [caption=".."] [align=".."] [size=".."] after=".." -->
 *   <!-- corral:schema:end id=".." -->
 * Everything outside the markers (front matter, free text) is kept as `raw` items and survives a rewrite.
 */
// =============================================================================
// 1. Redaction
// =============================================================================
const INTERNAL = /https?:\/\/(?:localhost|127\.[\d.]+|10\.[\d.]+|192\.168\.[\d.]+|172\.(?:1[6-9]|2\d|3[01])\.[\d.]+|\[::1\]|[\w.-]+\.(?:internal|local|corp|lan))[^\s)]*/gi;
/** One rule per kind of leak. `publicOnly` rules only apply to the public audience. */
const RULES = [
    { name: 'token', re: /\b(?:ghp|gho|ghs|ghu|ghr|github_pat|xox[baprs]|sk|pk)[-_][A-Za-z0-9_-]{16,}/g, to: '[redacted-token]' },
    { name: 'jwt', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g, to: '[redacted-token]' },
    { name: 'cloud-key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\bnpm_[A-Za-z0-9]{36}\b/g, to: '[redacted-token]' },
    { name: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----)?/g, to: '[redacted-key]' },
    { name: 'url-credentials', re: /(?<=:\/\/)[^\s/:@]+:[^\s/@]+@/g, to: '[redacted-credentials]@' },
    // TLD must be letters and the local part must start a token: `@org/repo@1.5.0-rc.1` is a release tag, not an e-mail.
    { name: 'email', re: /(?<![\w/.+-])[\w.+-]+@(?!users\.noreply\.github\.com\b)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g, to: '[email]' },
    { name: 'internal-url', re: INTERNAL, to: '[internal-url]', publicOnly: true },
];
const applies = (rule, audience) => !rule.publicOnly || audience === 'public';
export function redact(text, audience) {
    return RULES.reduce((t, r) => (applies(r, audience) ? t.replace(r.re, r.to) : t), text);
}
/** Names of the leak kinds still present in `text` (value-shaped only: the word “token” in prose is not a finding). */
export function findLeaks(text, audience = 'public') {
    return RULES.filter((r) => applies(r, audience) && new RegExp(r.re.source, r.re.flags.replace('g', '')).test(text)).map((r) => r.name);
}
// =============================================================================
// 2. Mini markdown → standalone HTML
// =============================================================================
export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const CSS = ':root{color-scheme:light dark}body{font:16px/1.6 system-ui;max-width:48rem;margin:2rem auto;padding:0 1rem;color:#1c1c1c;background:#fff}code{background:#f2f2f2;padding:.1em .3em;border-radius:3px}hr{border:0;border-top:1px solid #ddd}a{color:#000091}@media (prefers-color-scheme:dark){body{color:#e6e6e6;background:#161616}code{background:#2a2a2a}hr{border-top-color:#444}a{color:#8ab4ff}}@media print{body{max-width:none;margin:0}}';
export const PAGE_STYLE = CSS;
/** A deliberately tiny markdown → HTML (headings, lists, code, bold, italics, safe links). */
export function toHtml(md, title) {
    const inline = (s) => {
        const codes = [];
        // code spans first: nothing inside them may be touched (`DATABASE_URL_X` must not become <em>)
        let t = esc(s).replace(/`([^`]+)`/g, (_, code) => `\u0000${codes.push(code) - 1}\u0000`);
        t = t
            .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text, url) => (/^(?:https?:\/\/|[^:]*$)/i.test(url) ? `<a href="${url}">${text}</a>` : m))
            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
            .replace(/(^|[^\w])_([^_]+)_(?!\w)/g, '$1<em>$2</em>');
        return t.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
    };
    let html = '';
    let open = false;
    for (const l of md.split('\n')) {
        const li = /^- (.*)/.exec(l);
        if (open && !li)
            (html += '</ul>'), (open = false);
        const h = /^(#{1,3}) (.*)/.exec(l);
        if (li) {
            if (!open)
                (html += '<ul>'), (open = true);
            html += `<li>${inline(li[1])}</li>`;
        }
        else if (h)
            html += `<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`;
        else if (l === '---')
            html += '<hr>';
        else if (l.trim())
            html += `<p>${inline(l)}</p>`;
    }
    if (open)
        html += '</ul>';
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head><body>${html}</body></html>\n`;
}
// =============================================================================
// 3. Block markers
// =============================================================================
const START = /^\s*<!--\s*corral:(section|schema):start\b(.*?)-->\s*$/;
const END = /^\s*<!--\s*corral:(section|schema):end\s+id="([^"]*)"\s*-->\s*$/;
const ATTR = /([\w-]+)="([^"]*)"/g;
const SECTION_KEYS = ['id', 'type', 'locked', 'title', 'level', 'order', 'after'];
const SCHEMA_KEYS = ['id', 'ref', 'caption', 'align', 'size', 'after'];
// attribute values live inside an HTML comment: `"` and `-->` are the only things that can break it
const unq = (s) => s.replace(/&quot;/g, '"').replace(/--&gt;/g, '-->');
const enq = (s) => String(s).replace(/"/g, '&quot;').replace(/-->/g, '--&gt;');
const attrsOf = (s) => Object.fromEntries([...s.matchAll(ATTR)].map(([, k, v]) => [k, unq(v)]));
const isBlock = (b) => b.kind !== 'raw';
export const blocksOf = (items) => items.filter(isBlock);
const byId = (id) => (b) => isBlock(b) && b.id === id;
function makeBlock(kind, a, body, valid, reason, line) {
    const known = kind === 'section' ? SECTION_KEYS : SCHEMA_KEYS;
    const extra = Object.fromEntries(Object.entries(a).filter(([k]) => !known.includes(k))); // unknown attributes survive a rewrite
    const base = { kind, id: a.id ?? '', after: a.after ?? '', body, valid, reason, line, extra };
    if (kind === 'schema')
        return { ...base, ref: a.ref ?? '', caption: a.caption ?? '', align: a.align ?? '', size: a.size ?? '' };
    const type = a.type ?? 'section';
    return { ...base, type, title: a.title ?? '', level: type === 'cover' ? '' : (a.level ?? '1'), locked: a.locked === 'true', order: Number(a.order ?? 0) };
}
/**
 * Text → ordered items: { kind: 'raw', text } | section | schema.
 * Never throws: an unclosed block is reported (`valid: false`, `reason: 'unclosed'`) and stops at the next start marker,
 * so one broken block cannot swallow the following ones.
 */
export function parseDocument(content) {
    const lines = content.split('\n');
    const items = [];
    const problems = [];
    let raw = [];
    const flush = () => {
        if (raw.length)
            items.push({ kind: 'raw', text: raw.join('\n') });
        raw = [];
    };
    let i = 0;
    while (i < lines.length) {
        const s = START.exec(lines[i]);
        if (!s) {
            const orphan = END.exec(lines[i]);
            if (orphan)
                problems.push({ id: orphan[2], reason: 'orphan-end', line: i + 1 });
            raw.push(lines[i++]);
            continue;
        }
        flush();
        const [, kind, attrStr] = s;
        const a = attrsOf(attrStr);
        const line = i + 1;
        const body = [];
        let valid = false;
        let reason = 'unclosed';
        i++;
        while (i < lines.length) {
            if (START.test(lines[i]))
                break;
            const e = END.exec(lines[i]);
            if (e) {
                reason = e[1] === kind && e[2] === a.id ? null : 'mismatched-end';
                valid = reason === null;
                i++;
                break;
            }
            body.push(lines[i++]);
        }
        // a body of zero lines and a body of one blank line are the same thing here
        items.push(makeBlock(kind, a, body.length === 1 && body[0] === '' ? '' : body.join('\n'), valid, reason, line));
    }
    flush();
    return { items, problems };
}
function startTag(b) {
    const pairs = b.kind === 'section'
        ? [['id', b.id, 1], ['type', b.type, 1], ['locked', b.locked ? 'true' : '', 0], ['title', b.title, 0], ['level', b.type === 'cover' ? '' : b.level, 0], ['order', b.order, 1], ['after', b.after, 1]]
        : [['id', b.id, 1], ['ref', b.ref, 1], ['caption', b.caption, 0], ['align', b.align, 0], ['size', b.size, 0], ['after', b.after, 1]];
    for (const [k, v] of Object.entries(b.extra ?? {}))
        pairs.push([k, v, 0]);
    const attrs = pairs.filter(([, v, required]) => required || (v !== '' && v != null)).map(([k, v]) => `${k}="${enq(v ?? '')}"`);
    return `<!-- corral:${b.kind}:start ${attrs.join(' ')} -->`;
}
export function serialize(items) {
    const out = [];
    for (const it of items) {
        if (!isBlock(it))
            out.push(...it.text.split('\n'));
        else
            out.push(startTag(it), ...(it.body === '' ? [] : it.body.split('\n')), `<!-- corral:${it.kind}:end id="${enq(it.id)}" -->`);
    }
    return out.join('\n');
}
/** `order` = rank among the blocks, `after` = id of the previous block ('' for the first). */
export function relink(items) {
    let prev = '';
    let rank = 0;
    for (const b of items) {
        if (!isBlock(b))
            continue;
        b.order = rank++;
        b.after = prev;
        prev = b.id;
    }
    return items;
}
/** One blank line between two blocks, no leading blank, a final newline; merges neighbouring raw items. */
export function tidy(items) {
    const out = [];
    for (const it of items) {
        const prev = out.at(-1);
        if (!isBlock(it)) {
            if (prev && !isBlock(prev)) {
                if (prev.text.trim() === '' && it.text.trim() === '')
                    continue;
                out[out.length - 1] = { kind: 'raw', text: `${prev.text}\n${it.text}` };
            }
            else
                out.push({ ...it });
        }
        else {
            if (prev && isBlock(prev))
                out.push({ kind: 'raw', text: '' });
            out.push(it);
        }
    }
    while (out[0] && !isBlock(out[0]) && out[0].text.trim() === '')
        out.shift();
    if (out.length && isBlock(out.at(-1)))
        out.push({ kind: 'raw', text: '' });
    items.splice(0, items.length, ...out);
    return items;
}
/** @returns {{ ok: true } | { ok: false, reason: 'missing'|'locked'|'same'|'target-missing' }} */
export function moveBlock(items, id, afterId) {
    const from = items.findIndex(byId(id));
    if (from < 0)
        return { ok: false, reason: 'missing' };
    if (items[from].locked)
        return { ok: false, reason: 'locked' };
    if (id === afterId)
        return { ok: false, reason: 'same' };
    if (!items.some(byId(afterId)))
        return { ok: false, reason: 'target-missing' };
    const [blk] = items.splice(from, 1);
    items.splice(items.findIndex(byId(afterId)) + 1, 0, blk);
    return { ok: true };
}
/** @returns {{ ok: true } | { ok: false, reason: 'exists'|'target-missing' }} */
export function insertBlock(items, block, afterId) {
    if (items.some(byId(block.id)))
        return { ok: false, reason: 'exists' };
    const at = items.findIndex(byId(afterId));
    if (at < 0)
        return { ok: false, reason: 'target-missing' };
    items.splice(at + 1, 0, block);
    return { ok: true };
}
/** @returns {{ ok: true } | { ok: false, reason: 'missing'|'locked' }} */
export function removeBlock(items, id) {
    const at = items.findIndex(byId(id));
    if (at < 0)
        return { ok: false, reason: 'missing' };
    if (items[at].locked)
        return { ok: false, reason: 'locked' };
    items.splice(at, 1);
    return { ok: true };
}
export function newSchemaBlock({ id, ref, body, after = '', caption = '', align = 'center', size = '80%' }) {
    return { kind: 'schema', id, ref, caption, align, size, after, body, valid: true, reason: null, line: -1, extra: {} };
}
/** Structural findings. `fixable` ones are repaired by `relink()`; only `error` ones fail `docs test`. */
export function validateBlocks(items) {
    const findings = [];
    const seen = new Set();
    let prev = '';
    for (const b of blocksOf(items)) {
        if (seen.has(b.id))
            findings.push({ id: b.id, level: 'error', code: 'duplicate-id', msg: `identifiant en double : ${b.id}` });
        seen.add(b.id);
        if (b.after !== prev)
            findings.push({ id: b.id, level: 'warn', code: 'stale-after', fixable: true, msg: `${b.id}: after="${b.after}" but the previous block is "${prev}"` });
        prev = b.id;
    }
    return findings;
}
// =============================================================================
// 4. Liens entre documents
// =============================================================================
/** Ancre GitHub d'un titre (“## Architecture système” → #architecture-système). */
export const githubSlug = (title) => String(title).trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
/**
 * Réécrit les liens Markdown vers un autre document du même dossier (`[x](./DOC-SEC-001_…_v0.1.md#frag)`).
 * `resolve(fichier, fragment)` renvoie la nouvelle cible (ancre dans un document assemblé, ou fichier frère) ; null = laisser tel quel.
 * Les URL, les chemins avec dossier et les liens non .md ne sont jamais touchés.
 */
export function rewriteDocLinks(text, resolve) {
    return String(text).replace(/\]\(([^)\s]+)\)/g, (m, target) => {
        const [path, ...fr] = target.split('#');
        const file = path.replace(/^\.\//, '');
        if (!/\.md$/i.test(file) || /^[a-z][a-z0-9+.-]*:/i.test(file) || file.includes('/') || file.includes('\\'))
            return m;
        const to = resolve(file, fr.length ? `#${fr.join('#')}` : '');
        return to == null ? m : `](${to})`;
    });
}
