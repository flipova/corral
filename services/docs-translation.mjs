import { createHash } from 'node:crypto';
export const hashOf = (s) => createHash('sha1').update(s).digest('hex').slice(0, 12);
// --- language codes -----------------------------------------------------------------------------------------------
/** Name shown in the language selector, in the language itself. */
export const LANG_NAMES = { fr: 'Français', en: 'English', de: 'Deutsch', es: 'Español', it: 'Italiano', pt: 'Português', nl: 'Nederlands', pl: 'Polski', ro: 'Română', tr: 'Türkçe', ja: '日本語', ko: '한국어', ru: 'Русский', uk: 'Українська', zh: '中文', sv: 'Svenska', da: 'Dansk', fi: 'Suomi', cs: 'Čeština', el: 'Ελληνικά', hu: 'Magyar', id: 'Indonesia', nb: 'Norsk', bg: 'Български', ar: 'العربية' };
export const LANG_RE = /^[a-z]{2}(?:-[A-Za-z]{2,4})?$/;
export const parseLangs = (value) => [...new Set(String(value ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))];
export const langName = (code) => LANG_NAMES[code] ?? LANG_NAMES[code.split('-')[0] ?? ''] ?? code;
// --- protection ---------------------------------------------------------------------------------------------------
const escapeXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescapeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, '&');
const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// in priority order: the leftmost match wins, then the first alternative that matches there
const INLINE = [
    '\\[\\?[^\\]\\n]*\\]', // [?zone to fill]
    '\\[=[\\w.-]+\\]', // [=auto.key]
    '\\{\\{[^}\\n]*\\}\\}', // {{placeholder}}
    '`+[^`\\n]*`+', // inline code
    '\\]\\([^)\\n]*\\)', // link / image target
    '<https?:[^>\\s]+>', // autolink
    '</?[A-Za-z][^>\\n]*>', // inline HTML
    'https?://[^\\s)>\\]]+', // bare URL
    '\\b[A-Z][A-Z0-9]{1,7}-[A-Z0-9]+-\\d{2,}\\b', // document reference
    '!?\\[|\\]', // link / image brackets
    '\\*\\*|__', // strong
    '(?<![\\p{L}\\p{N}*_])[*_](?=[^\\s*_])|(?<=[^\\s*_])[*_](?![\\p{L}\\p{N}*_])', // emphasis
];
/** @returns {{ xml: string, tokens: string[] }} */
export function protect(text, terms = []) {
    const sorted = [...terms].filter(Boolean).sort((a, b) => b.length - a.length);
    const termRe = sorted.length ? `(?<![\\p{L}\\p{N}])(?:${sorted.map(reEscape).join('|')})(?![\\p{L}\\p{N}])` : null;
    const re = new RegExp([...INLINE, ...(termRe ? [termRe] : [])].join('|'), 'gu');
    const tokens = [];
    let xml = '';
    let last = 0;
    for (const m of text.matchAll(re)) {
        xml += escapeXml(text.slice(last, m.index));
        xml += `<x i="${tokens.length}"/>`;
        tokens.push(m[0]);
        last = m.index + m[0].length;
    }
    return { xml: xml + escapeXml(text.slice(last)), tokens };
}
const TAG = /<x\s+i=["'](\d+)["']\s*(?:\/>|>\s*<\/x>)/g;
/** Puts the tokens back. Throws when one was lost, duplicated or invented. */
export function restore(xml, tokens) {
    const seen = new Map();
    const out = xml.replace(TAG, (_, i) => {
        const n = Number(i);
        if (!(n in tokens))
            throw new Error(`unknown token ${n}`);
        seen.set(n, (seen.get(n) ?? 0) + 1);
        return `\u0000${n}\u0000`;
    });
    for (let n = 0; n < tokens.length; n++)
        if (seen.get(n) !== 1)
            throw new Error(`token ${n} (${tokens[n]}) ${seen.get(n) ? 'duplicated' : 'lost'}`);
    return unescapeXml(out).replace(/\u0000(\d+)\u0000/g, (_, n) => tokens[Number(n)]);
}
/** A segment is worth translating when some letters remain outside the protected tokens. */
const translatable = (text, terms) => /\p{L}/u.test(protect(text, terms).xml.replace(/<x i="\d+"\/>/g, ''));
// --- segmentation of Markdown ---------------------------------------------------------------------------------------
const RE = {
    fence: /^\s*(```|~~~)/,
    comment: /^\s*<!--.*-->\s*$/,
    commentStart: /^\s*<!--/,
    htmlLine: /^\s*<\/?[A-Za-z][^>]*>\s*$/,
    rule: /^\s*([-*_])(\s*\1){2,}\s*$/,
    sep: /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/,
    heading: /^(\s{0,3}#{1,6}\s+)(.*?)(\s+#+\s*)?$/,
    row: /^\s*\|.*\|\s*$/,
    item: /^(\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)(.*)$/,
    quote: /^(\s*>+\s?)(.*)$/,
    linkDef: /^\s*\[[^\]]+\]:\s+\S+/,
};
/** Cells of a table row, without splitting on `|` inside inline code or escaped (`\|`). */
function cellsOf(line) {
    const cells = [];
    let cur = '';
    let code = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '`')
            code = !code;
        if (ch === '\\' && line[i + 1] === '|') {
            cur += '\\|';
            i++;
        }
        else if (ch === '|' && !code) {
            cells.push(cur);
            cur = '';
        }
        else
            cur += ch;
    }
    cells.push(cur);
    return cells;
}
/**
 * Splits Markdown into parts: { raw } (kept as is) and { seg } (text to translate). `parts.map(raw ?? seg)` is the document.
 * @param {string} md @param {string[]} [terms]
 */
export function segmentMarkdown(md, terms = []) {
    const parts = [];
    const raw = (text) => text !== '' && parts.push({ raw: text });
    const seg = (text) => {
        if (!text)
            return;
        if (!translatable(text, terms))
            return raw(text);
        const lead = (/^\s*/.exec(text) ?? [''])[0];
        const trail = (/\s*$/.exec(text.slice(lead.length)) ?? [""])[0];
        raw(lead);
        parts.push({ seg: text.slice(lead.length, text.length - trail.length) });
        raw(trail);
    };
    const lines = md.split('\n');
    let fence = null;
    let comment = false;
    let para = [];
    const flush = () => {
        if (!para.length)
            return;
        seg(para.join('\n'));
        para = [];
    };
    lines.forEach((line, i) => {
        const nl = i < lines.length - 1 ? '\n' : '';
        const done = (fn) => {
            flush();
            fn();
            raw(nl);
        };
        if (fence) {
            raw(line + nl);
            if (new RegExp(`^\\s*${fence}`).test(line))
                fence = null;
            return;
        }
        if (comment) {
            raw(line + nl);
            if (line.includes('-->'))
                comment = false;
            return;
        }
        const f = RE.fence.exec(line);
        if (f)
            return (flush(), (fence = f[1]), raw(line + nl));
        if (RE.commentStart.test(line)) {
            flush();
            raw(line + nl);
            if (!RE.comment.test(line))
                comment = true;
            return;
        }
        if (line.trim() === '')
            return done(() => raw(line));
        if (RE.htmlLine.test(line) || RE.rule.test(line) || RE.sep.test(line) || RE.linkDef.test(line))
            return done(() => raw(line));
        const h = RE.heading.exec(line);
        if (h)
            return done(() => (raw(h[1]), seg(h[2]), raw(h[3] ?? '')));
        if (RE.row.test(line)) {
            return done(() => {
                const cells = cellsOf(line);
                cells.forEach((cell, k) => {
                    if (k > 0)
                        raw('|');
                    if (k === 0 || k === cells.length - 1)
                        raw(cell);
                    else
                        seg(cell);
                });
            });
        }
        const it = RE.item.exec(line);
        if (it)
            return done(() => (raw(it[1]), seg(it[2])));
        const q = RE.quote.exec(line);
        if (q)
            return done(() => (raw(q[1]), seg(q[2])));
        if (/^\s/.test(line))
            return done(() => seg(line));
        // plain paragraph line: consecutive ones form one segment (sentences span lines)
        para.push(line);
        const next = lines[i + 1];
        const ends = next === undefined || next.trim() === '' || RE.fence.test(next) || RE.heading.test(next) || RE.row.test(next) || RE.item.test(next) || RE.quote.test(next) || RE.htmlLine.test(next) || RE.rule.test(next) || RE.commentStart.test(next) || /^\s/.test(next);
        if (ends) {
            flush();
            raw(nl);
        }
    });
    flush();
    return parts;
}
// --- plan / apply --------------------------------------------------------------------------------------------------
/**
 * Looks every segment up in the cache.
 * @returns {{ text: string, missing: {key:string, src:string}[], translated: number, total: number }}
 */
export function applyMarkdown(md, cache, terms = []) {
    const missing = new Map();
    const keys = new Set();
    let translated = 0;
    let total = 0;
    const text = segmentMarkdown(md, terms)
        .map((p) => {
        if (p.raw !== undefined)
            return p.raw;
        total++;
        const key = hashOf(p.seg);
        keys.add(key);
        const hit = cache?.entries?.[key];
        if (hit && hit.src === p.seg) {
            translated++;
            return hit.tgt;
        }
        missing.set(key, p.seg);
        return p.seg;
    })
        .join('');
    return { text, missing: [...missing].map(([key, src]) => ({ key, src })), translated, total, keys: [...keys] };
}
/** A single string (title, label): one segment, no Markdown structure. */
export function applyString(str, cache, terms = []) {
    if (!str || !translatable(str, terms))
        return { text: str, missing: [], translated: 0, total: 0, keys: [] };
    const key = hashOf(str);
    const hit = cache?.entries?.[key];
    if (hit && hit.src === str)
        return { text: hit.tgt, missing: [], translated: 1, total: 1, keys: [key] };
    return { text: str, missing: [{ key, src: str }], translated: 0, total: 1, keys: [key] };
}
