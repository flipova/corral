/**
 * docs-fields: moteur des templates “quasi interactifs” (pur : aucune E/S, aucun import corral).
 *
 * Deux sortes de zones, toutes entre crochets, distinguées par un DRAPEAU placé juste après `[` :
 *
 *   [?consigne]   zone À REMPLIR par une personne (ou un LLM). Reste visible tant qu'elle n'est pas remplie.
 *                 Le type est déduit de la consigne : date (JJ/MM/AAAA), choix (“Brouillon / En revue / Validé”), texte.
 *   [=clé]        zone AUTOMATIQUE remplie par le script (page de garde, journal des modifications…).
 *                 Résolue, elle devient  <!--auto:clé-->valeur<!--/auto-->  : la valeur est lisible telle quelle
 *                 (GitHub, éditeur) et le script sait encore la rafraîchir (`docs fill --auto`, `--set doc.status=Validated`).
 *
 * Pourquoi un drapeau plutôt que des crochets nus : `[Titre]` est indiscernable d'un lien de référence Markdown,
 * d'une case `[ ]`, ou d'un libellé Mermaid. `[?…]` / `[=…]` ne collisionnent avec rien (ni Markdown, ni pandoc, ni Mermaid).
 * Une zone peut être enveloppée de `*…*` / `**…**` / `_…_` / `` `…` `` (consigne en italique) : l'enveloppe disparaît au remplissage.
 *
 * Les zones sont repérées partout, y compris dans les blocs ```mermaid (la valeur y est nettoyée : pas de `[`, `]`, `"`)
 * et dans les cellules de tableau (`|` échappé, retour ligne → <br>).
 */
// ─── motif ───────────────────────────────────────────────────────────────────────────────────────────────────────
// groupes : 1 enveloppe ouvrante · 2 drapeau · 3 contenu · 4 enveloppe fermante
export const FIELD_SRC = String.raw `(\*{1,3}|_{1,2}|\x60)?\[([?=])([^\[\]\n]*)\](\*{1,3}|_{1,2}|\x60)?`;
const fieldRe = () => new RegExp(FIELD_SRC, 'g');
const zoneRe = () => /<!--auto:([\w.-]+)-->([\s\S]*?)<!--\/auto-->/g;
const FENCE = /^\s*(```+|~~~+)\s*([\w-]*)/;
/** Clés résolues seulement au rendu (elles dépendent du document entier) : jamais écrites dans le fichier. */
export const RENDER_KEYS = new Set(['toc']);
/** Documentation des clés automatiques (affichée par `corral docs fields --keys`). */
export const AUTO_KEYS = {
    'doc.title': 'Document title (--title, otherwise "<product>, <template type>")',
    'doc.ref': 'Reference (--ref)',
    'doc.version': 'Document version, without the "v" (folder documentation/vX.Y)',
    'doc.date': 'Date DD/MM/YYYY (creation; refreshed by `docs fill --auto`)',
    'doc.owner': 'Owner (--owner, otherwise git config user.name, otherwise first owner of the product sheet)',
    'doc.status': 'Review status (Draft at creation; `--set doc.status=Validated`)',
    org: 'Organisation',
    repo: 'Repository name',
    'product.name': 'Product name (corral.product.json)',
    'license.kind': 'Licence of the repository (LICENSE file)',
    'license.holder': 'Copyright holder named in LICENSE',
    'product.description': 'Product description',
    'product.version': 'Product version',
    'product.type': 'Type de produit',
    'product.stack': 'Stack, comma-separated',
    year: 'Current year',
    today: 'Date of the day DD/MM/YYYY',
    'git.user': 'Auteur git courant',
    'git.log': 'Latest commits (bullet list)',
    toc: 'Table of contents (generated at rendering)',
    //: données issues des autres commandes (voir core/facts.mjs) : elles se rafraîchissent avec `docs fill --auto`
    'sbom.components': 'Number of components in the SBOM (corral docs sbom)',
    'sbom.date': 'Date of the latest SBOM',
    'licenses.summary': 'Licenses of the production dependencies (e.g. "40 MIT, 5 Apache-2.0")',
    'licenses.denied': 'Dependencies whose license is denied by the policy (corral docs licenses)',
    'legal.documents': 'Generated legal drafts (corral docs legal generate), bullet list',
    'release.latest': 'Latest tagged version',
    'git.branch': 'Current branch of the clone',
    'git.remote': 'URL of the remote repository',
    'repo.url': 'Web page of the repository on the forge',
    'repo.issues': 'Issues page on the forge',
    'ci.runner': 'Where CI jobs run: local, hosted or mixed (read from the workflows)',
    'forge.name': 'Forge used (GitHub, GitLab, Gitea…)',
};
// ─── hygiène des sources ─────────────────────────────────────────────────────────────────────────────────────────
const CP1252 = new Map([[0x20ac, 0x80], [0x201a, 0x82], [0x0192, 0x83], [0x201e, 0x84], [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87], [0x02c6, 0x88], [0x2030, 0x89], [0x0160, 0x8a], [0x2039, 0x8b], [0x0152, 0x8c], [0x017d, 0x8e], [0x2018, 0x91], [0x2019, 0x92], [0x201c, 0x93], [0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97], [0x02dc, 0x98], [0x2122, 0x99], [0x0161, 0x9a], [0x203a, 0x9b], [0x0153, 0x9c], [0x017e, 0x9e], [0x0178, 0x9f]]);
const MOJIBAKE = /[Â-ô][\u0080-¿ŒœŠšŸŽžƒˆ˜\u2013\u2014‘-„†-•…‰‹›€™]/;
export const looksMojibake = (s) => MOJIBAKE.test(s);
/** “Ã©” → “é” : du UTF-8 relu en cp1252. Sans effet si le texte n'est pas uniformément corrompu (jamais de perte). */
export function fixMojibake(s) {
    if (!MOJIBAKE.test(s))
        return s;
    const bytes = [];
    for (const ch of s) {
        const cp = ch.codePointAt(0);
        if (cp <= 0xff)
            bytes.push(cp);
        else if (CP1252.has(cp))
            bytes.push(CP1252.get(cp));
        else
            return s; // un vrai caractère Unicode hors cp1252 : le fichier est mixte, on n'y touche pas
    }
    const out = Buffer.from(bytes).toString('utf8');
    return out.includes('�') ? s : out;
}
/** BOM retiré, fins de ligne en LF, encodage réparé. */
export const normalizeSource = (s) => fixMojibake(String(s).replace(/^﻿/, '').replace(/\r\n?/g, '\n'));
// ─── dates ───────────────────────────────────────────────────────────────────────────────────────────────────────
const pad = (n) => String(n).padStart(2, '0');
export const fmtDate = (d = new Date()) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
// ─── parcours ligne à ligne (sait où l'on est : bloc de code, tableau) ───────────────────────────────────────────
export function mapLines(text, fn) {
    let fence = null;
    return text
        .split('\n')
        .map((line, no) => {
        const f = FENCE.exec(line);
        if (f) {
            if (!fence)
                fence = { mark: f[1][0], lang: f[2].toLowerCase() };
            else if (f[1][0] === fence.mark && !f[2])
                fence = null;
            return line;
        }
        return fn(line, { no, fence, table: !fence && /^\s*\|/.test(line) });
    })
        .join('\n');
}
/** Une valeur ne doit pas casser l'endroit où elle atterrit. */
function clean(value, ctx) {
    let v = String(value).replace(/\r/g, '');
    if (ctx.fence?.lang === 'mermaid')
        return v.replace(/\n+/g, ' ').replace(/["[\]]/g, "'").trim();
    if (ctx.fence)
        return v;
    if (ctx.table)
        return v.replace(/\n+/g, '<br>').replace(/(?<!\\)\|/g, '\\|');
    return v;
}
// ─── type d'une consigne ─────────────────────────────────────────────────────────────────────────────────────────
const DATE_HINT = /JJ\s*\/\s*MM\s*\/\s*AAAA|DD\s*\/\s*MM\s*\/\s*YYYY/i;
/** date | choice (liste fermée proposée, la saisie libre reste possible) | long | text */
export function kindOf(hint) {
    if (DATE_HINT.test(hint))
        return { kind: 'date' };
    const parts = hint.split(/\s+\/\s+/).map((s) => s.trim());
    // “Brouillon / En revue / Validé” est un choix ; “Utilisateur / client” est un libellé (minuscule) : texte libre.
    if (parts.length >= 2 && parts.length <= 6 && parts.every((p) => p && p.length <= 28 && /^[\p{Lu}\d]/u.test(p) && !/[.:;?!]/.test(p)))
        return { kind: 'choice', choices: parts };
    return { kind: hint.length > 70 ? 'long' : 'text' };
}
// ─── cœur : visite de toutes les zones ───────────────────────────────────────────────────────────────────────────
/**
 * Appelle cb(field) pour chaque zone ; cb renvoie une valeur (la zone est remplacée) ou undefined (elle reste).
 * field = { n, k, flag, hint, line, inFence, lang, table, kind?, choices? }
 *   n  rang parmi TOUTES les zones · k rang (à partir de 1) parmi les zones “à remplir” (0 pour une zone auto).
 */
function eachField(text, cb) {
    let n = 0;
    let k = 0;
    return mapLines(text, (line, ctx) => line.replace(fieldRe(), (m, open, flag, inner, close) => {
        const hint = inner.trim();
        const f = { n: n++, k: flag === '?' ? ++k : 0, flag, hint, line: ctx.no + 1, inFence: !!ctx.fence, lang: ctx.fence?.lang ?? '', table: ctx.table, ...(flag === '?' ? kindOf(hint) : {}) };
        const r = cb(f);
        if (r === undefined || r === null)
            return m;
        const value = clean(r, ctx);
        const wrapped = open && close && open === close; // *[?x]* → la consigne en italique disparaît avec elle
        const body = flag === '=' && !ctx.fence ? `<!--auto:${hint}-->${value}<!--/auto-->` : value;
        return wrapped ? body : `${open ?? ''}${body}${close ?? ''}`;
    }));
}
export const scanFields = (text) => {
    const out = [];
    eachField(text, (f) => (out.push(f), undefined));
    return out;
};
/** Zones “à remplir” encore présentes. */
export const unfilled = (text) => scanFields(text).filter((f) => f.flag === '?');
/** Zones automatiques non résolues (hors clés de rendu). */
export const unresolvedAuto = (text) => scanFields(text).filter((f) => f.flag === '=' && !RENDER_KEYS.has(f.hint));
/** Zones déjà résolues : [{ key, value }]. */
export const autoZones = (text) => [...text.matchAll(zoneRe())].map((m) => ({ key: m[1], value: m[2] }));
/**
 * Remplit des zones “à remplir”. pick(field) → valeur | undefined (laisser).
 * @returns {{ text: string, filled: number }}
 */
export function fillFields(text, pick) {
    let filled = 0;
    const out = eachField(text, (f) => {
        if (f.flag !== '?')
            return undefined;
        const v = pick(f);
        if (v === undefined || v === null)
            return undefined;
        filled++;
        return v;
    });
    return { text: out, filled };
}
/**
 * Résout les zones automatiques.
 *   - `[=clé]` → `<!--auto:clé-->valeur<!--/auto-->` (valeur brute dans un bloc de code)
 *   - refresh : les zones déjà résolues sont recalculées (seulement si la valeur change)
 *   - keys    : se limiter à ces clés (ex. `--set doc.status=Validated`)
 * Les clés inconnues sont rapportées, jamais devinées.
 * @returns {{ text: string, changed: number, unknown: string[] }}
 */
export function resolveAuto(text, values, { refresh = false, keys = null } = {}) {
    const unknown = new Set();
    let changed = 0;
    const wanted = (key) => !keys || keys.includes(key);
    let out = eachField(text, (f) => {
        if (f.flag !== '=' || RENDER_KEYS.has(f.hint) || !wanted(f.hint))
            return undefined;
        if (values[f.hint] === undefined)
            return unknown.add(f.hint), undefined;
        changed++;
        return values[f.hint];
    });
    if (refresh) {
        out = out.replace(zoneRe(), (m, key, old, offset, whole) => {
            if (!wanted(key) || values[key] === undefined)
                return m;
            const lineStart = whole.lastIndexOf('\n', offset) + 1;
            const ctx = { fence: null, table: /^\s*\|/.test(whole.slice(lineStart, offset + 1)) };
            const next = clean(values[key], ctx);
            if (next === old)
                return m;
            changed++;
            return `<!--auto:${key}-->${next}<!--/auto-->`;
        });
    }
    return { text: out, changed, unknown: [...unknown] };
}
/** Valeurs des clés automatiques à partir d'entrées déjà calculées (pur : les E/S sont faites par l'appelant). */
export function autoValues(i) {
    const sheet = i.sheet ?? {};
    const v = {
        'doc.title': i.title,
        'doc.ref': i.ref,
        'doc.version': i.version?.replace(/^v/, ''),
        'doc.date': i.date ?? fmtDate(),
        'doc.owner': i.owner,
        'doc.status': i.status ?? 'Brouillon',
        org: i.org,
        repo: i.repo,
        'product.name': sheet.name,
        'product.description': sheet.description,
        'product.version': sheet.version,
        'product.type': sheet.type,
        'product.stack': (sheet.stack ?? []).join(', '),
        year: String(new Date().getFullYear()),
        today: fmtDate(),
        'git.user': i.owner,
        'git.log': (i.log ?? []).slice(0, 15).map((l) => `- ${l}`).join('\n'),
        ...(i.facts ?? {}),
    };
    return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== null && x !== ''));
}
/** “clé=valeur” → { key, value } (coupe au premier “=”). */
export function parseAssignments(list = []) {
    return [].concat(list).map((s) => {
        const at = String(s).indexOf('=');
        return at < 1 ? { key: String(s), value: '' } : { key: s.slice(0, at).trim(), value: s.slice(at + 1) };
    });
}
/** Identifiant stable d'une zone dans un document : “sec-2#3” = 3e zone à remplir du bloc sec-2. */
export const fieldId = (blockId, f) => `${blockId}#${f.k}`;
