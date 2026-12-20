export class YamlError extends Error {
    line;
    constructor(message, line) { super(line ? `line ${line}: ${message}` : message); this.line = line; }
}
const indentOf = (l) => l.length - l.trimStart().length;
function stripComment(s) {
    let q = null;
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (q) {
            if (ch === q && !(q === '"' && s[i - 1] === '\\') && !(q === "'" && s[i + 1] === "'"))
                q = null;
            else if (q === "'" && ch === "'" && s[i + 1] === "'")
                i++;
        }
        else if (ch === '"' || ch === "'") {
            if (i === 0 || /[\s[{,:]/.test(s[i - 1]))
                q = ch;
        }
        else if (ch === '#' && (i === 0 || /\s/.test(s[i - 1])))
            return s.slice(0, i).trimEnd();
    }
    return s.trimEnd();
}
function unquote(t, line) {
    if (t.startsWith('"')) {
        if (!t.endsWith('"') || t.length < 2)
            throw new YamlError('unterminated double-quoted string', line);
        try {
            return JSON.parse(t);
        }
        catch {
            return t.slice(1, -1).replace(/\\(.)/g, '$1');
        }
    }
    if (!t.endsWith("'") || t.length < 2)
        throw new YamlError('unterminated single-quoted string', line);
    return t.slice(1, -1).replace(/''/g, "'");
}
function scalar(raw, line) {
    const t = raw.trim();
    if (t === '')
        return null;
    if (t[0] === '"' || t[0] === "'")
        return unquote(t, line);
    if (t[0] === '&' || t[0] === '*' || t.startsWith('<<'))
        throw new YamlError('anchors and aliases are not supported', line);
    if (t[0] === '!')
        throw new YamlError('tags are not supported', line);
    if (t[0] === '[' || t[0] === '{')
        return flow(t, line);
    if (/^(true|True|TRUE)$/.test(t))
        return true;
    if (/^(false|False|FALSE)$/.test(t))
        return false;
    if (/^(null|Null|NULL|~)$/.test(t))
        return null;
    if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(t))
        return Number(t);
    // YAML refuses ": " inside an unquoted value ("Nested mappings are not allowed in compact mappings"); so do we
    if (/: |:$/.test(t))
        throw new YamlError('Nested mappings are not allowed in compact mappings: quote the value that contains ": "', line);
    return t;
}
function splitTop(s, line) {
    const parts = [];
    let depth = 0;
    let q = null;
    let cur = '';
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (q) {
            cur += ch;
            if (ch === q && s[i - 1] !== '\\')
                q = null;
            continue;
        }
        if (ch === '"' || ch === "'") {
            q = ch;
            cur += ch;
            continue;
        }
        if (ch === '[' || ch === '{')
            depth++;
        if (ch === ']' || ch === '}')
            depth--;
        if (ch === ',' && depth === 0) {
            parts.push(cur);
            cur = '';
        }
        else
            cur += ch;
    }
    if (q || depth !== 0)
        throw new YamlError('flow collection is not closed on its line', line);
    if (cur.trim() !== '')
        parts.push(cur);
    return parts;
}
function flow(t, line) {
    const open = t[0];
    const close = open === '[' ? ']' : '}';
    if (!t.endsWith(close))
        throw new YamlError('flow collections must close on the same line', line);
    const inner = t.slice(1, -1);
    const parts = splitTop(inner, line);
    if (open === '[')
        return parts.map((p) => scalar(p, line));
    const o = {};
    for (const p of parts) {
        const i = keyEnd(p.trim());
        if (i < 0)
            throw new YamlError(`expected "key: value" in {…}, got “${p.trim()}”`, line);
        const k = p.trim().slice(0, i);
        o[k[0] === '"' || k[0] === "'" ? unquote(k, line) : k] = scalar(p.trim().slice(i + 1), line);
    }
    return o;
}
/** Index of the ":" that ends a mapping key in `s` (outside quotes, followed by space or end), or -1. */
function keyEnd(s) {
    let q = null;
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (q) {
            if (ch === q && s[i - 1] !== '\\')
                q = null;
            continue;
        }
        if (i === 0 && (ch === '"' || ch === "'")) {
            q = ch;
            continue;
        }
        if (ch === '[' || ch === '{') {
            if (i === 0)
                return -1;
        }
        if (ch === ':' && (i === s.length - 1 || s[i + 1] === ' '))
            return i;
    }
    return -1;
}
export function parse(text) {
    const src = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
    if (src.some((l) => /^---\s*\S/.test(l) || (/^---\s*$/.test(l) && src.indexOf(l) !== src.findIndex((x) => /^---\s*$/.test(x)))))
        throw new YamlError('several documents in one file are not supported');
    const lines = [];
    for (let i = 0; i < src.length; i++) {
        const raw = src[i];
        if (/^\t/.test(raw))
            throw new YamlError('tabs cannot indent YAML', i + 1);
        if (raw.trim() === '' || raw.trim().startsWith('#') || /^---\s*$/.test(raw) || /^\.\.\.\s*$/.test(raw)) {
            lines.push({ blank: true, raw, n: i + 1, indent: 0 });
            continue;
        }
        lines.push({ raw, n: i + 1, indent: indentOf(raw), text: raw });
    }
    let pos = 0;
    const skip = () => { while (pos < lines.length && lines[pos].blank)
        pos++; };
    function block(minIndent) {
        skip();
        if (pos >= lines.length)
            return null;
        const l = lines[pos];
        if (l.indent < minIndent)
            return null;
        const body = stripComment(l.raw.trim());
        if (body === '-' || body.startsWith('- '))
            return sequence(l.indent);
        if (keyEnd(body) >= 0)
            return mapping(l.indent);
        pos++;
        return scalar(body, l.n);
    }
    function blockScalar(header, parentIndent, n) {
        const m = /^([|>])([+-]?)(\d)?([+-]?)$/.exec(header);
        if (!m)
            throw new YamlError(`unsupported block scalar header “${header}”`, n);
        const chomp = m[2] || m[4];
        const folded = m[1] === '>';
        const collected = [];
        let blockIndent = m[3] ? parentIndent + Number(m[3]) : null;
        while (pos < lines.length) {
            const l = lines[pos];
            if (l.blank && l.raw.trim() === '') {
                collected.push('');
                pos++;
                continue;
            }
            const ind = l.blank ? indentOf(l.raw) : l.indent;
            if (blockIndent === null) {
                if (ind <= parentIndent)
                    break;
                blockIndent = ind;
            }
            if (ind < blockIndent)
                break;
            collected.push(l.raw.slice(blockIndent));
            pos++;
        }
        let trailing = 0;
        while (collected.length && collected[collected.length - 1] === '') {
            collected.pop();
            trailing++;
        }
        let out = folded ? collected.join('\n').replace(/([^\n])\n(?=[^\n])/g, '$1 ') : collected.join('\n');
        if (chomp === '-')
            return out;
        out += '\n';
        if (chomp === '+')
            out += '\n'.repeat(trailing);
        return out;
    }
    function valueAfter(rest, indent, n) {
        const r = stripComment(rest.trim());
        if (r === '') {
            skip();
            const nxt = lines[pos];
            if (nxt && nxt.indent > indent)
                return block(indent + 1);
            return null;
        }
        if (/^[|>][+-]?\d?[+-]?$/.test(r))
            return blockScalar(r, indent, n);
        // plain scalar continued on following, more indented lines
        if (!/^["'[{]/.test(r) && !/^[&*!]/.test(r)) {
            let acc = r;
            while (pos < lines.length && !lines[pos].blank && lines[pos].indent > indent && keyEnd(stripComment(lines[pos].raw.trim())) < 0 && !/^-(\s|$)/.test(lines[pos].raw.trim())) {
                acc += ` ${stripComment(lines[pos].raw.trim())}`;
                pos++;
            }
            return scalar(acc, n);
        }
        return scalar(r, n);
    }
    function mapping(indent) {
        const o = {};
        for (;;) {
            skip();
            if (pos >= lines.length)
                break;
            const l = lines[pos];
            if (l.indent < indent)
                break;
            if (l.indent > indent)
                throw new YamlError('unexpected indentation', l.n);
            const body = stripComment(l.raw.trim());
            if (body === '-' || body.startsWith('- '))
                break;
            const i = keyEnd(body);
            if (i < 0)
                throw new YamlError(`expected "key: value", got “${body}”`, l.n);
            let k = body.slice(0, i).trim();
            if (k[0] === '"' || k[0] === "'")
                k = unquote(k, l.n);
            else if (k[0] === '&' || k[0] === '*' || k === '<<')
                throw new YamlError('anchors, aliases and merge keys are not supported', l.n);
            if (Object.hasOwn(o, k))
                throw new YamlError(`duplicate key “${k}”`, l.n);
            pos++;
            const rest = body.slice(i + 1);
            // a sequence may sit at the SAME indent as its key
            if (rest.trim() === '' && pos < lines.length) {
                skip();
                const nx = lines[pos];
                if (nx && !nx.blank && nx.indent === indent && /^-(\s|$)/.test(nx.raw.trim())) {
                    o[k] = sequence(indent);
                    continue;
                }
            }
            o[k] = valueAfter(rest, indent, l.n);
        }
        return o;
    }
    function sequence(indent) {
        const a = [];
        for (;;) {
            skip();
            if (pos >= lines.length)
                break;
            const l = lines[pos];
            if (l.indent < indent)
                break;
            if (l.indent > indent)
                throw new YamlError('unexpected indentation', l.n);
            const body = stripComment(l.raw.trim());
            if (!(body === '-' || body.startsWith('- ')))
                break;
            const rest = body === '-' ? '' : body.slice(2);
            if (rest.trim() === '') {
                pos++;
                a.push(valueAfter('', indent, l.n));
                continue;
            }
            const i = keyEnd(rest.trim());
            if (i >= 0 && !/^[[{]/.test(rest.trim())) {
                // "- key: value" opens a mapping whose other keys are indented under the key
                const childIndent = indent + 2 + (rest.length - rest.trimStart().length);
                lines[pos] = { ...l, raw: `${' '.repeat(childIndent)}${rest.trim()}`, indent: childIndent, text: rest };
                a.push(mapping(childIndent));
            }
            else {
                pos++;
                a.push(valueAfter(rest, indent, l.n));
            }
        }
        return a;
    }
    const result = block(0);
    skip();
    if (pos < lines.length)
        throw new YamlError('unexpected content', lines[pos].n);
    return result;
}
// --- writer ---------------------------------------------------------------------------
const NEEDS_QUOTE = /^(true|false|null|yes|no|on|off|~)$/i;
const looksNumeric = (s) => /^[-+]?(\d[\d_]*)(\.\d+)?([eE][-+]?\d+)?$/.test(s) || /^0x[0-9a-f]+$/i.test(s);
function scalarText(v) {
    if (v === null || v === undefined)
        return 'null';
    if (typeof v === 'boolean' || typeof v === 'number')
        return String(v);
    const s = String(v);
    if (s === '')
        return "''";
    const risky = NEEDS_QUOTE.test(s) || looksNumeric(s) || /^[\s]|[\s]$/.test(s) || /^[-?:,[\]{}#&*!|>'"%@`]/.test(s) || /: |\s#|:$/.test(s) || /[\u0000-\u001f]/.test(s);
    return risky ? JSON.stringify(s) : s;
}
export function stringify(value, { indent = 0 } = {}) {
    const pad = ' '.repeat(indent);
    const lines = [];
    const isObj = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
    const emitValue = (key, v, ind) => {
        const p = ' '.repeat(ind);
        if (Array.isArray(v)) {
            if (v.length === 0) {
                lines.push(`${p}${key}: []`);
                return;
            }
            lines.push(`${p}${key}:`);
            emitSeq(v, ind + 2);
        }
        else if (isObj(v)) {
            if (Object.keys(v).length === 0) {
                lines.push(`${p}${key}: {}`);
                return;
            }
            lines.push(`${p}${key}:`);
            emitMap(v, ind + 2);
        }
        else if (typeof v === 'string' && v.includes('\n')) {
            const body = v.endsWith('\n') ? v.slice(0, -1) : v;
            lines.push(`${p}${key}: |${v.endsWith('\n') ? '' : '-'}`);
            for (const l of body.split('\n'))
                lines.push(l === '' ? '' : `${p}  ${l}`);
        }
        else
            lines.push(`${p}${key}: ${scalarText(v)}`);
    };
    const keyText = (k) => (/^[A-Za-z0-9_][\w./-]*$/.test(k) && !NEEDS_QUOTE.test(k) || k === 'on' ? k : JSON.stringify(k));
    function emitMap(o, ind) { for (const [k, v] of Object.entries(o))
        emitValue(keyText(k), v, ind); }
    function emitSeq(a, ind) {
        const p = ' '.repeat(ind);
        for (const v of a) {
            if (isObj(v) && Object.keys(v).length) {
                const sub = [];
                const save = lines.length;
                emitMap(v, ind + 2);
                const chunk = lines.splice(save);
                chunk[0] = `${p}- ${chunk[0].slice(ind + 2)}`;
                sub.push(...chunk);
                lines.push(...sub);
            }
            else if (Array.isArray(v) && v.length) {
                lines.push(`${p}-`);
                emitSeq(v, ind + 2);
            }
            else if (typeof v === 'string' && v.includes('\n')) {
                const body = v.endsWith('\n') ? v.slice(0, -1) : v;
                lines.push(`${p}- |${v.endsWith('\n') ? '' : '-'}`);
                for (const l of body.split('\n'))
                    lines.push(l === '' ? '' : `${p}  ${l}`);
            }
            else
                lines.push(`${p}- ${isObj(v) ? '{}' : Array.isArray(v) ? '[]' : scalarText(v)}`);
        }
    }
    if (isObj(value))
        emitMap(value, indent);
    else if (Array.isArray(value))
        emitSeq(value, indent);
    else
        lines.push(`${pad}${scalarText(value)}`);
    return `${lines.join('\n')}\n`;
}
