/**
 * Edits of the files a repository owns (package.json, package-lock.json, corral.product.json, Cargo.toml, pyproject.toml) that
 * change ONLY what they change: the other bytes of the file stay as they were (indentation, key order, line endings, arrays written
 * on one line, the final newline). JSON.stringify of the whole file rewrites its layout; these functions patch the spans instead.
 *
 *   setJson(text, ['license'], 'MIT', { after: ['author', 'description'] })    one value, inserted next to a sibling when new
 *   removeJson(text, ['private'])
 *   editJson(text, (d) => { d.version = '1.2.0' })                              any edit of the parsed value, applied as patches
 *   setTomlKey(text, ['package'], 'license', '"MIT"', { after: ['version'] })  one key of a TOML section
 */
/** The spans of a JSON text (throws on invalid JSON, like JSON.parse). */
function scan(text) {
    let i = 0;
    const ws = () => { while (i < text.length && /\s/.test(text[i]))
        i++; };
    const fail = () => { throw new SyntaxError(`invalid JSON at ${i}`); };
    const str = () => {
        const s = i;
        if (text[i] !== '"')
            fail();
        i++;
        while (i < text.length && text[i] !== '"')
            i += text[i] === '\\' ? 2 : 1;
        if (i >= text.length)
            fail();
        i++;
        return JSON.parse(text.slice(s, i));
    };
    const value = () => {
        ws();
        const start = i;
        if (text[i] === '{') {
            i++;
            const members = [];
            ws();
            if (text[i] === '}') {
                i++;
                return { start, end: i, kind: 'object', members };
            }
            for (;;) {
                ws();
                const ks = i;
                const key = str();
                const ke = i;
                ws();
                if (text[i] !== ':')
                    fail();
                i++;
                members.push({ key, start: ks, keyEnd: ke, value: value() });
                ws();
                if (text[i] === ',') {
                    i++;
                    continue;
                }
                if (text[i] === '}') {
                    i++;
                    return { start, end: i, kind: 'object', members };
                }
                fail();
            }
        }
        if (text[i] === '[') {
            i++;
            const items = [];
            ws();
            if (text[i] === ']') {
                i++;
                return { start, end: i, kind: 'array', items };
            }
            for (;;) {
                items.push(value());
                ws();
                if (text[i] === ',') {
                    i++;
                    continue;
                }
                if (text[i] === ']') {
                    i++;
                    return { start, end: i, kind: 'array', items };
                }
                fail();
            }
        }
        if (text[i] === '"') {
            str();
            return { start, end: i, kind: 'scalar' };
        }
        const m = /^(-?\d+(\.\d+)?([eE][+-]?\d+)?|true|false|null)/.exec(text.slice(i, i + 64));
        if (!m)
            fail();
        i += m[0].length;
        return { start, end: i, kind: 'scalar' };
    };
    const root = value();
    ws();
    if (i !== text.length)
        fail();
    return root;
}
const eolOf = (t) => (t.includes('\r\n') ? '\r\n' : '\n');
/** The file's indentation unit: a tab, or the spaces of its first indented key. */
export const indentOf = (t) => (/^\t+"/m.test(t) ? '\t' : /^( +)["{[\]}]/m.exec(t)?.[1] ?? '  ');
const lineIndent = (t, at) => { const s = t.lastIndexOf('\n', at - 1) + 1; return /^[ \t]*/.exec(t.slice(s))?.[0] ?? ''; };
const oneLine = (t, n) => !t.slice(n.start, n.end).includes('\n');
/** A value written the way the file writes: its unit, its line endings, continued at `base`. */
const render = (v, t, base, inline) => (inline ? JSON.stringify(v) : JSON.stringify(v, null, indentOf(t)).split('\n').join(`${eolOf(t)}${base}`));
function find(root, path) {
    let node = root;
    let parent;
    let member;
    let depth = 0;
    for (const k of path) {
        if (!node)
            break;
        if (node.kind === 'object' && typeof k === 'string') {
            const m = node.members?.find((x) => x.key === k);
            if (!m)
                return { parent: node, depth };
            parent = node;
            member = m;
            node = m.value;
        }
        else if (node.kind === 'array' && typeof k === 'number' && node.items?.[k]) {
            parent = node;
            member = undefined;
            node = node.items[k];
        }
        else
            return { parent: node, depth };
        depth++;
    }
    return { node, parent, member, depth };
}
/** `value` at `path` (objects created as needed). A new key goes after the first of `after` present, else after the last key. */
export function setJson(text, path, value, { after = [] } = {}) {
    const root = scan(text);
    const f = find(root, path);
    if (f.node && f.depth === path.length) {
        if (JSON.stringify(JSON.parse(text.slice(f.node.start, f.node.end))) === JSON.stringify(value))
            return text;
        return text.slice(0, f.node.start) + render(value, text, lineIndent(text, f.node.start), oneLine(text, f.node) && f.node.kind !== 'scalar') + text.slice(f.node.end);
    }
    const obj = f.parent ?? root;
    if (obj.kind !== 'object')
        throw new Error(`cannot set ${path.join('.')}: not an object`);
    // the missing part of the path becomes nested objects
    const rest = path.slice(f.depth);
    let v = value;
    for (const k of rest.slice(1).reverse())
        v = { [String(k)]: v };
    const key = String(rest[0]);
    const ms = obj.members ?? [];
    const inline = oneLine(text, obj);
    if (!ms.length) {
        // an empty object opens on lines, unless the whole file is on one line
        const flat = !text.trim().includes('\n') && text.trim().length > 2;
        const base = lineIndent(text, obj.start);
        const inner = base + indentOf(text);
        const body = flat ? `{ ${JSON.stringify(key)}: ${JSON.stringify(v)} }` : `{${eolOf(text)}${inner}${JSON.stringify(key)}: ${render(v, text, inner, false)}${eolOf(text)}${base}}`;
        return text.slice(0, obj.start) + body + text.slice(obj.end);
    }
    const anchor = after.map((a) => ms.find((m) => m.key === a)).find(Boolean) ?? ms[ms.length - 1];
    const ind = inline ? '' : lineIndent(text, anchor.start);
    const sep = inline ? ', ' : `,${eolOf(text)}${ind}`;
    // the file's own way of writing `"key": value` (": ", ":", " : ")
    const gap = text.slice(anchor.keyEnd, anchor.value.start).replace(/[\r\n].*$/s, '') || ': ';
    const ins = `${sep}${JSON.stringify(key)}${gap}${render(v, text, ind, inline)}`;
    return text.slice(0, anchor.value.end) + ins + text.slice(anchor.value.end);
}
/** The key at `path` taken out, with its comma; unchanged when absent. */
export function removeJson(text, path) {
    const root = scan(text);
    const f = find(root, path);
    if (!f.node || f.depth !== path.length || !f.member || !f.parent?.members)
        return text;
    const ms = f.parent.members;
    const i = ms.indexOf(f.member);
    if (i < ms.length - 1)
        return text.slice(0, f.member.start) + text.slice(ms[i + 1].start);
    if (i > 0)
        return text.slice(0, ms[i - 1].value.end) + text.slice(f.member.value.end);
    return text.slice(0, f.parent.start + 1) + text.slice(f.parent.end - 1);
}
const isObj = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
/** Any edit of the parsed value, written back as patches of the changed spans only. */
export function editJson(text, edit) {
    let before;
    try {
        before = JSON.parse(text);
    }
    catch {
        return { error: 'not valid JSON' };
    }
    const after = structuredClone(before);
    edit(after);
    const ops = [];
    const diff = (a, b, path) => {
        if (isObj(a) && isObj(b)) {
            const keys = Object.keys(b);
            keys.forEach((k, n) => {
                if (!(k in a))
                    ops.push({ path: [...path, k], value: b[k], after: keys.slice(0, n).reverse().filter((x) => x in a) });
                else
                    diff(a[k], b[k], [...path, k]);
            });
            for (const k of Object.keys(a))
                if (!(k in b))
                    ops.push({ path: [...path, k], del: true });
        }
        else if (JSON.stringify(a) !== JSON.stringify(b))
            ops.push({ path, value: b });
    };
    diff(before, after, []);
    let out = text;
    try {
        for (const o of ops)
            out = o.del ? removeJson(out, o.path) : o.path.length ? setJson(out, o.path, o.value, { after: o.after }) : `${render(o.value, out, '', false)}${/\r?\n$/.test(out) ? eolOf(out) : ''}`;
    }
    catch (e) {
        return { error: e.message };
    }
    return { text: out };
}
/**
 * `key = value` (value already written in TOML: '"MIT"') in the first of `sections` present ('' = before any header). A new key goes
 * after the first of `after` in that section, else at its end. Null when none of the sections exists.
 */
export function setTomlKey(text, sections, key, value, { after = [] } = {}) {
    const eol = eolOf(text);
    const lines = text.split(/\r?\n/);
    const header = (l) => /^\s*\[{1,2}\s*([^\]]+?)\s*\]{1,2}\s*(#.*)?$/.exec(l)?.[1];
    const keyRe = (k) => new RegExp(`^\\s*${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=`);
    for (const want of sections) {
        let cur = '';
        let from = -1;
        let to = lines.length;
        for (let i = 0; i < lines.length; i++) {
            const h = header(lines[i]);
            if (h !== undefined) {
                if (from >= 0) {
                    to = i;
                    break;
                }
                cur = h;
                if (cur === want)
                    from = i + 1;
                continue;
            }
            if (want === '' && cur === '' && from < 0)
                from = 0;
        }
        if (from < 0)
            continue;
        for (let i = from; i < to; i++) {
            if (!keyRe(key).test(lines[i]))
                continue;
            const m = /^(\s*[^=]+=\s*)(.*?)(\s*#.*)?$/.exec(lines[i]);
            if (m[2].trim() === value)
                return text;
            // a multi-line inline table or array is left to a person
            if (/^[{[]/.test(m[2].trim()) && !/[}\]]\s*$/.test(m[2].trim()))
                return null;
            lines[i] = `${m[1]}${value}${m[3] ?? ''}`;
            return lines.join(eol);
        }
        let at = -1;
        for (const a of after) {
            for (let i = from; i < to; i++)
                if (keyRe(a).test(lines[i])) {
                    at = i;
                    break;
                }
            if (at >= 0)
                break;
        }
        if (at < 0) {
            at = to - 1;
            while (at >= from && !lines[at].trim())
                at--;
        }
        lines.splice(at + 1, 0, `${key} = ${value}`);
        return lines.join(eol);
    }
    return null;
}
