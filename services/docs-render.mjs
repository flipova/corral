/**
 * docs-render: rendu des documents versionnés (pur : aucune E/S, aucun import corral).
 *
 *   renderMarkdown()     Markdown (GFM utile : tableaux, listes imbriquées, cases, citations, blocs de code, images) → HTML
 *   renderDocHtml()      un document <PREFIX>-*.md (couverture + sections + schémas numérotés) → <article>
 *   renderDocMarkdown()  le même document, en Markdown propre (sans marqueurs corral ni zones auto)
 *   coverMeta()          lit le tableau de la page de garde (titre, référence, version, statut…)
 *   schemaBody/Title()   retire le titre et le pied “Modèle de schéma” d'un schéma inséré comme bloc
 *
 * Sécurité : tout le texte est échappé ; seul <br> est conservé ; les URL javascript:/vbscript:/data:(non-image) sont refusées.
 * `toHtml()` de docs-core reste inchangé (autres commandes) : ce rendu-ci est celui des documents versionnés.
 */
import { blocksOf, esc } from './docs-core.mjs';
export const AUDIENCE_LEVEL = { public: 0, team: 1, internal: 2, audit: 3 };
/** Un bloc peut porter audience="team|internal|audit" : il n'est publié que pour une audience au moins aussi élevée. */
export const blockVisible = (b, audience = 'public') => (AUDIENCE_LEVEL[b.extra?.audience] ?? 0) <= (AUDIENCE_LEVEL[audience] ?? 0);
// ─── inline ──────────────────────────────────────────────────────────────────────────────────────────────────────
const BAD_URL = /^\s*(?:javascript|vbscript|data(?!:image\/))\s*:/i;
const safeUrl = (u) => (BAD_URL.test(u) ? '#' : u);
const fieldify = (html) => html
    .replace(/\[\?([^[\]\n]*)\]/g, '<span class="field" title="To fill in">[$1]</span>')
    .replace(/\[=([^[\]\n]*)\]/g, '<span class="field auto" title="Automatic field not resolved">[=$1]</span>');
export function inline(raw, o = {}) {
    const stash = [];
    const keep = (h) => `\u0000${stash.push(h) - 1}\u0000`;
    const hl = o.fields === 'plain' ? (h) => h : fieldify;
    let t = String(raw)
        .replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, (_, ch) => keep(esc(ch)))
        .replace(/`([^`]+)`/g, (_, code) => keep(`<code>${hl(esc(code))}</code>`));
    t = esc(t)
        .replace(/&lt;br\s*\/?&gt;/gi, '<br>')
        .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;(.*?)&quot;)?\)/g, (_, alt, src, title) => keep(`<img src="${safeUrl(src)}" alt="${alt}"${title ? ` title="${title}"` : ''}>`))
        .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;(.*?)&quot;)?\)/g, (_, text, url) => keep(`<a href="${safeUrl(url)}">${hl(text)}</a>`))
        .replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a, b) => `<strong>${a ?? b}</strong>`)
        .replace(/(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])/g, '<em>$1</em>')
        .replace(/(?<!\w)_(?!\s)([^_\n]+?)(?<!\s)_(?!\w)/g, '<em>$1</em>')
        .replace(/~~(.+?)~~/g, '<del>$1</del>');
    t = hl(t);
    return t.replace(/\u0000(\d+)\u0000/g, (_, i) => stash[i]);
}
const plain = (s) => String(s).replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~]/g, '').replace(/\[[?=]([^[\]]*)\]/g, '$1').trim();
export const slug = (s) => plain(s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'section';
// ─── blocs ───────────────────────────────────────────────────────────────────────────────────────────────────────
const FENCE_OPEN = /^\s*(```+|~~~+)\s*([\w-]*)\s*$/;
const FENCE_CLOSE = /^\s*(```+|~~~+)\s*$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const LI = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const ROW = /^\s*\|.*\|\s*$/;
const SEP = /^\s*(?=[^|]*\|)\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const TOC = '\u0001TOC\u0001';
const splitRow = (l) => l
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, '|'));
const startsBlock = (l, next) => FENCE_OPEN.test(l) || HEADING.test(l) || HR.test(l) || /^\s*>/.test(l) || LI.test(l) || (ROW.test(l) && next !== undefined && SEP.test(next));
function renderList(items, o) {
    let html = '';
    const stack = [];
    for (const it of items) {
        const tag = it.ordered ? 'ol' : 'ul';
        while (stack.length && it.indent < stack.at(-1).indent)
            html += `</li></${stack.pop().tag}>`;
        if (!stack.length || it.indent > stack.at(-1).indent) {
            html += `<${tag}>`;
            stack.push({ indent: it.indent, tag });
        }
        else
            html += '</li>';
        const task = /^\[( |x|X)\]\s+(.*)$/.exec(it.text);
        html += task ? `<li class="task"><span class="chk">${task[1] === ' ' ? '☐' : '☑'}</span> ${inline(task[2], o)}` : `<li>${inline(it.text, o)}`;
    }
    while (stack.length)
        html += `</li></${stack.pop().tag}>`;
    return html;
}
function renderTable(rows, align, o) {
    const [head, ...body] = rows;
    const cell = (tag, c, i) => `<${tag}${align[i] ? ` style="text-align:${align[i]}"` : ''}>${inline(c, o)}</${tag}>`;
    const th = head.some((c) => c) ? `<thead><tr>${head.map((c, i) => cell('th', c, i)).join('')}</tr></thead>` : ''; // en-tête vide : pas de bandeau
    return `<table>${th}<tbody>${body.map((r) => `<tr>${head.map((_, i) => cell('td', r[i] ?? '', i)).join('')}</tr>`).join('')}</tbody></table>`;
}
/**
 * @param {string} md
 * @param {{ headings?: object[], slugs?: Set<string>, idPrefix?: string, fields?: 'highlight'|'plain', toc?: boolean }} [o]
 *   headings  reçoit { level, text, id } de chaque titre (table des matières)
 *   toc:false laisse le marqueur de la table des matières : l'appelant le remplace une fois tous les titres connus
 */
export function renderMarkdown(md, o = {}) {
    const ctx = { headings: o.headings ?? [], slugs: o.slugs ?? new Set(), idPrefix: o.idPrefix ?? '', fields: o.fields, toc: o.toc !== false };
    const lines = String(md).replace(/<!--[\s\S]*?-->/g, '').split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        if (!line.trim()) {
            i++;
            continue;
        }
        let m = FENCE_OPEN.exec(line);
        if (m) {
            const code = [];
            i++;
            while (i < lines.length && !FENCE_CLOSE.test(lines[i]))
                code.push(lines[i++]);
            i++;
            const lang = m[2].toLowerCase();
            out.push(lang === 'mermaid' ? `<pre class="mermaid">${esc(code.join('\n'))}</pre>` : `<pre><code${lang ? ` class="language-${esc(lang)}"` : ''}>${esc(code.join('\n'))}</code></pre>`);
            continue;
        }
        if ((m = HEADING.exec(line))) {
            const level = m[1].length;
            let id = ctx.idPrefix + slug(m[2]);
            for (let n = 2; ctx.slugs.has(id); n++)
                id = `${ctx.idPrefix}${slug(m[2])}-${n}`;
            ctx.slugs.add(id);
            ctx.headings.push({ level, text: plain(m[2]), id });
            out.push(`<h${level} id="${id}">${inline(m[2], ctx)}</h${level}>`);
            i++;
            continue;
        }
        if (HR.test(line)) {
            out.push('<hr>');
            i++;
            continue;
        }
        if (ROW.test(line) && i + 1 < lines.length && SEP.test(lines[i + 1])) {
            const align = splitRow(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : /^:-/.test(c) ? 'left' : ''));
            const rows = [splitRow(line)];
            i += 2;
            while (i < lines.length && ROW.test(lines[i]))
                rows.push(splitRow(lines[i++]));
            out.push(renderTable(rows, align, ctx));
            continue;
        }
        if (/^\s*>/.test(line)) {
            const q = [];
            while (i < lines.length && /^\s*>/.test(lines[i]))
                q.push(lines[i++].replace(/^\s*> ?/, ''));
            out.push(`<blockquote>${renderMarkdown(q.join('\n'), { ...ctx, toc: false })}</blockquote>`);
            continue;
        }
        if (LI.test(line)) {
            const items = [];
            while (i < lines.length) {
                const l = lines[i];
                if (!l.trim()) {
                    // une liste “aérée” (lignes vides entre les puces) reste une seule liste
                    let j = i;
                    while (j < lines.length && !lines[j].trim())
                        j++;
                    if (j < lines.length && LI.test(lines[j])) {
                        i = j;
                        continue;
                    }
                    break;
                }
                const li = LI.exec(l);
                if (li)
                    items.push({ indent: li[1].length, ordered: /\d/.test(li[2]), text: li[3] }), i++;
                else if (/^\s{2,}\S/.test(l) && items.length && !HEADING.test(l))
                    items.at(-1).text += ` ${l.trim()}`, i++;
                else
                    break;
            }
            out.push(renderList(items, ctx));
            continue;
        }
        const para = [];
        while (i < lines.length && lines[i].trim() && (para.length === 0 || !startsBlock(lines[i], lines[i + 1])))
            para.push(lines[i++]);
        const text = para.map((l, n) => (n < para.length - 1 && /(?: {2,}|\\)$/.test(l) ? `${l.replace(/(?: {2,}|\\)$/, '')}<br>` : l)).join('\n');
        out.push(text.trim() === '[=toc]' ? TOC : `<p>${inline(text.replace(/\n/g, ' ').replace(/<br> /g, '<br>'), ctx)}</p>`);
    }
    const html = out.join('\n');
    return ctx.toc ? html.replace(TOC, renderToc(ctx.headings)) : html;
}
/** Table des matières (niveaux 1 et 2). */
export function renderToc(headings, max = 2) {
    const hs = headings.filter((h) => h.level <= max);
    if (!hs.length)
        return '';
    return `<nav class="toc"><ul>${hs.map((h) => `<li class="l${h.level}"><a href="#${h.id}">${esc(h.text)}</a></li>`).join('')}</ul></nav>`;
}
// ─── page de garde, schémas ──────────────────────────────────────────────────────────────────────────────────────
// English labels first; the French ones stay readable so documents written from the French templates of an assets pack keep working
const COVER_ROWS = { title: '(?:Document title|Titre du document)', ref: '(?:Reference|R[ée]f[ée]rence)', version: 'Version', date: 'Date', owner: '(?:Owner|Propri[ée]taire)', status: '(?:Status|Statut)', reviewers: '(?:Reviewers|Relecteurs)' };
/** Valeurs du tableau “Informations du document” (undefined tant que la zone n'est pas remplie). */
export function coverMeta(items) {
    const body = (blocksOf(items).find((b) => b.type === 'cover')?.body ?? '').replace(/<!--[\s\S]*?-->/g, '');
    const out = {};
    for (const [key, label] of Object.entries(COVER_ROWS)) {
        const v = new RegExp(`\\|\\s*\\*\\*${label}[^|]*\\*\\*\\s*\\|\\s*([^|]*?)\\s*\\|`, 'i').exec(body)?.[1]?.replace(/^[*_]+|[*_]+$/g, '').trim();
        if (v && !/^\[[?=]/.test(v))
            out[key] = v;
    }
    return out;
}
export const schemaTitle = (md) => /^#\s+(.+)$/m.exec(md)?.[1].trim() ?? '';
/** Corps d'un schéma sans son titre (devient la légende) ni son pied “Modèle de schéma”. */
export const schemaBody = (md) => String(md)
    .replace(/^\s*#\s+.*\n/, '')
    .replace(/\n-{3,}[ \t]*\n\s*\*[^\n]*Modèle de schéma[^\n]*\*\s*$/, '')
    .trim();
export const mermaidOf = (body) => [...String(body).matchAll(/```mermaid[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1].trim());
const withoutMermaid = (body) => String(body).replace(/```mermaid[^\n]*\n[\s\S]*?```/g, '').trim();
const figureLabel = (b, n) => `Figure ${n}: ${(b.caption || b.ref).replace(/^Figure\s*[\u2014\u2013:-]\s*/i, '')}`;
const SIZE = /^\d{1,3}(?:\.\d+)?(?:%|px|rem|em)$/;
function renderSchema(b, n, o) {
    const fig = o.figure?.(b, n);
    const align = ['left', 'center', 'right'].includes(b.align) ? b.align : 'center';
    const size = SIZE.test(b.size) ? b.size : '80%';
    const media = !fig ? '' : fig.kind === 'img' ? `<img src="${esc(safeUrl(fig.src))}" alt="${esc(figureLabel(b, n))}" style="width:${size}">` : `<pre class="mermaid">${esc(fig.code)}</pre>`;
    const tables = b.extra?.tables === 'false' ? '' : renderMarkdown(withoutMermaid(b.body), { ...o.md, toc: false });
    return `<figure class="schema" id="${esc((o.idPrefix ?? '') + b.id)}" style="text-align:${align}">${media}<figcaption>${esc(figureLabel(b, n))}</figcaption></figure>${tables ? `<div class="schema-data">${tables}</div>` : ''}`;
}
// ─── documents ───────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * @param {{ id: string, items: object[] }} doc
 * @param {{ audience?: string, figure?: (b: object, n: number) => ({kind:'img',src:string}|{kind:'code',code:string}|null), headings?: object[], slugs?: Set<string>, fields?: string }} o
 */
export function renderDocHtml(doc, o = {}) {
    const idPrefix = `${doc.id}--`;
    const headings = [];
    const md = { headings, slugs: o.slugs ?? new Set(), idPrefix, fields: o.fields, toc: false };
    const parts = [];
    let n = 0;
    for (const b of blocksOf(doc.items)) {
        if (!blockVisible(b, o.audience))
            continue;
        if (b.kind === 'schema')
            parts.push(renderSchema(b, ++n, { ...o, md, idPrefix }));
        else if (b.type === 'cover')
            parts.push(`<header class="doc-cover">${o.logoHtml ?? ''}${renderMarkdown(b.body, md)}</header>`);
        else
            parts.push(`<section class="block" id="${esc(idPrefix + b.id)}">${renderMarkdown(b.body, md)}</section>`);
    }
    o.headings?.push(...headings);
    return `<article class="doc" id="${esc(doc.id)}">${parts.join('\n').replace(TOC, renderToc(headings))}</article>`;
}
/** Remonte les titres d'un cran (ou plus) en sautant les blocs de code. */
export function shiftHeadings(md, by) {
    if (!by)
        return md;
    let fenced = false;
    return md
        .split('\n')
        .map((l) => {
        if (/^\s*(```|~~~)/.test(l))
            fenced = !fenced;
        const h = !fenced && /^(#{1,6})(\s.*)$/.exec(l);
        return h ? `${'#'.repeat(Math.min(6, h[1].length + by))}${h[2]}` : l;
    })
        .join('\n');
}
/** Markdown propre : plus de marqueurs corral, plus de zones auto, schémas légendés (Mermaid conservé : GitHub le rend). */
export function renderDocMarkdown(doc, { audience = 'public', shift = 0 } = {}) {
    const out = [];
    let n = 0;
    for (const b of blocksOf(doc.items)) {
        if (!blockVisible(b, audience))
            continue;
        const body = b.body.replace(/<!--[\s\S]*?-->/g, '').trim();
        out.push(b.kind === 'schema' ? `${body}\n\n*${figureLabel(b, ++n)}*` : shiftHeadings(body, shift));
    }
    return out.join('\n\n');
}
