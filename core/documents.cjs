'use strict';
/**
 * Versioned documents from the templates of an assets pack, as the Corral CLI does (`corral docs …`), so the two
 * stay compatible:
 *
 *   assets pack (<org>.assets)            repository
 *    docs/metadata.json   templates  ─▶   documentation/vX.Y/<REF>_<template>_vX.Y.md
 *    docs/md/NN_*.md      schemas
 *    design/, visuals/logos/
 *
 * A document is a sequence of blocks (<!-- corral:section:start … -->). It holds two kinds of zones:
 *   [?instruction]  to fill by a person (text, date "JJ/MM/AAAA", choice "A / B / C")
 *   [=key]          automatic, written as <!--auto:key-->value<!--/auto--> (refreshable)
 * The zone engine is services/docs-fields.mjs, the block engine services/docs-core.mjs (both from the CLI).
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const DOC_FILE = /^[A-Z][A-Z0-9]{1,7}-.+\.md$/;
const REF_RE = /^[A-Z][A-Z0-9]{1,7}-[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
const VERSION_RE = /^v\d+\.\d+$/;
const KIT = path.join(__dirname, '..', 'data', 'assets-kit');
/** The neutral design layer and logos of a pack created locally (not the design of any existing brand). */
const GENERIC = path.join(__dirname, '..', 'data', 'assets-generic');

let fieldsMod, coreMod;
const fields = async () => (fieldsMod ||= await import('../services/docs-fields.mjs'));
const core = async () => (coreMod ||= await import('../services/docs-core.mjs'));
const exists = p => fs.access(p).then(() => true, () => false);
const revisionOf = text => crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);
const cmpVersion = (a, b) => { const [a1, a2] = a.slice(1).split('.').map(Number); const [b1, b2] = b.slice(1).split('.').map(Number); return a1 - b1 || a2 - b2; };

// ---- the assets pack ---------------------------------------------------------------------------------------------------

/** Where a pack may be, in the order of the CLI. `org` may be a GitLab path (its last part counts). */
function packCandidates({ explicit = [], workspace, org = '' }) {
  const name = String(org).split('/').pop();
  const roots = [workspace, path.join(workspace, '..'), path.join(workspace, '..', '..')];
  return [
    ...explicit.filter(Boolean).map(dir => ({ dir: path.resolve(workspace, dir), strict: false, explicit: true })),
    ...[...new Set(name ? [name, name.toLowerCase()] : [])].flatMap(o => [o + '.assets', o + '-assets', o + '.local.assets']).flatMap(n => roots.map(r => ({ dir: path.join(r, n), strict: false }))),
    ...['assets', 'docs-assets'].flatMap(n => roots.map(r => ({ dir: path.join(r, n), strict: true }))),
  ];
}

async function findPack(options) {
  for (const c of packCandidates(options)) {
    if (await exists(path.join(c.dir, c.strict ? path.join('docs', 'metadata.json') : ''))) return c.dir;
  }
  return null;
}

/** A label for a template: the pack's TEMPLATES.md table if it has one, else the cover's first bold line. */
function labelsFromIndex(text) {
  const out = {};
  for (const line of String(text || '').split('\n')) {
    const m = /^\|\s*(\d{2})\s*\|\s*([^|]+?)\s*\|\s*([^|]*?)\s*\|/.exec(line);
    if (m) out[m[1]] = { label: m[2], use: m[3] };
  }
  return out;
}
const sentence = s => s ? s.charAt(0) + s.slice(1).toLowerCase() : s;
function coverLabel(source) {
  const m = /\*\*([^*\n]{3,80})\*\*/.exec(source);
  return m ? sentence(m[1].trim()) : '';
}

/** What the pack holds and what is missing. Never throws. */
async function packStatus(dir) {
  const status = { dir, ok: false, metadata: false, templates: [], schemas: [], images: {}, design: {}, problems: [] };
  if (!dir) return status;
  const metaPath = path.join(dir, 'docs', 'metadata.json');
  let meta;
  try { meta = JSON.parse(await fs.readFile(metaPath, 'utf8')); status.metadata = true; } catch (e) {
    status.problems.push(e.code === 'ENOENT' ? 'docs/metadata.json is missing' : 'docs/metadata.json is not valid JSON');
    return status;
  }
  const base = path.dirname(metaPath);
  status.brand = meta.brand || '';
  const index = labelsFromIndex(await fs.readFile(path.join(base, 'TEMPLATES.md'), 'utf8').catch(() => ''));
  for (const [key, rel] of Object.entries(meta.templates || {})) {
    if (typeof rel !== 'string') continue;
    const file = path.join(base, rel);
    const source = await fs.readFile(file, 'utf8').catch(() => null);
    status.templates.push({ key, file: rel, exists: source !== null, label: index[key]?.label || (source ? coverLabel(source) : '') || path.basename(rel, '.md').replace(/^\d+_/, '').replace(/_/g, ' '), use: index[key]?.use || '' });
    if (source === null) status.problems.push('template ' + key + ' missing: ' + rel);
  }
  for (const [id, info] of Object.entries(meta.schemas || {})) {
    const md = info?.md ? await exists(path.join(base, info.md)) : false;
    const png = info?.png ? await exists(path.join(base, info.png)) : false;
    let title = id;
    if (md) title = (/^#\s+(.+)$/m.exec(await fs.readFile(path.join(base, info.md), 'utf8'))?.[1] || id).trim();
    status.schemas.push({ id, title, md, png });
  }
  for (const [k, rel] of Object.entries(meta.images || {})) status.images[k] = typeof rel === 'string' && await exists(path.join(base, rel));
  for (const f of ['tokens.xml', 'themes.xml']) status.design[f] = await exists(path.join(dir, 'design', f));
  status.templates.sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
  status.ok = status.templates.some(t => t.exists);
  if (!status.templates.length) status.problems.push('no template in metadata.json');
  return status;
}

async function loadPack(dir) {
  const metaPath = path.join(dir, 'docs', 'metadata.json');
  const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
  return { dir, meta, base: path.dirname(metaPath) };
}

/**
 * Writes a pack the tool accepts into `dir` (which must not hold one already): the template and schema kit,
 * docs/metadata.json, the design registry, the place for the logos, a README and a .gitignore.
 * Returns the files written (relative).
 */
const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** The neutral mark (a rounded square with three lines of text) and the name beside it. */
const MARK = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s / 64})"><rect width="64" height="64" rx="14" fill="#245B65"/><rect x="15" y="17" width="33" height="7" rx="3.5" fill="#fff"/><rect x="15" y="29" width="26" height="7" rx="3.5" fill="#fff" fill-opacity=".86"/><rect x="15" y="41" width="18" height="7" rx="3.5" fill="#fff" fill-opacity=".72"/></g>`;
function genericLogos(name) {
  const label = xml(name || 'Organization');
  const width = n => Math.round(Math.max(4, String(name || 'Organization').length) * n);
  const font = 'font-family="system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif"';
  return {
    'visuals/logos/logo-cover.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="${96 + width(26)}" height="80" viewBox="0 0 ${96 + width(26)} 80" role="img" aria-label="${label}">${MARK(0, 8, 64)}<text x="84" y="52" ${font} font-size="34" font-weight="650" fill="#181C21">${label}</text></svg>\n`,
    'visuals/logos/logo-header.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="${44 + width(13)}" height="32" viewBox="0 0 ${44 + width(13)} 32" role="img" aria-label="${label}">${MARK(0, 2, 28)}<text x="38" y="22" ${font} font-size="17" font-weight="600" fill="#181C21">${label}</text></svg>\n`,
    'visuals/logos/logo-footer.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="${34 + width(10)}" height="24" viewBox="0 0 ${34 + width(10)} 24" role="img" aria-label="${label}">${MARK(0, 2, 20)}<text x="28" y="16" ${font} font-size="13" fill="#535C66">${label}</text></svg>\n`,
    'visuals/logos/mark.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" role="img" aria-label="${label}">${MARK(0, 0, 64)}</svg>\n`,
  };
}

/**
 * A new pack: the templates and schemas of the kit, dressed with a neutral design layer and generic logos bearing the
 * organization's name (never the brand the kit was written for). `local`: a pack of this workspace only, named
 * `<org>.local.assets` by the caller and marked as such in docs/metadata.json.
 */
async function scaffoldPack(dir, { brand = '', org = '', local = false } = {}) {
  if (await exists(path.join(dir, 'docs', 'metadata.json'))) throw Error('An assets pack already exists in ' + dir);
  const written = [];
  const copy = async (from, to, skip = () => false) => {
    const entries = await fs.readdir(from, { withFileTypes: true });
    for (const e of entries) {
      const a = path.join(from, e.name), b = path.join(to, e.name);
      if (skip(path.relative(from === KIT ? KIT : from, a), a)) continue;
      if (e.isDirectory()) await copy(a, b, skip);
      else { await fs.mkdir(path.dirname(b), { recursive: true }); await fs.copyFile(a, b, fs.constants.COPYFILE_EXCL); written.push(path.relative(dir, b)); }
    }
  };
  const name = brand || org.split('/').pop() || '';
  await copy(KIT, dir, (_rel, a) => path.relative(KIT, a).split(path.sep)[0] === 'design');
  {
    await copy(GENERIC, dir);
    for (const [rel, text] of Object.entries(genericLogos(name))) {
      await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
      await fs.writeFile(path.join(dir, rel), text, { flag: 'wx' });
      written.push(rel.split('/').join(path.sep));
    }
    // The kit's texts speak of its own brand: the local pack speaks of the organization.
    const neutral = async (rel, fix) => { const f = path.join(dir, rel); if (await exists(f)) await fs.writeFile(f, fix(await fs.readFile(f, 'utf8'))); };
    await neutral('docs/TEMPLATES.md', s => s.replace(/^# .*$/m, '# Modèles du pack ' + (name || 'local')));
    await neutral('docs/md/schemas/Bibliotheque_de_Schemas.md', s => s.replace(/Charte : bleu `#000091`, blanc, noir\./, 'Charte : celle de design/themes.xml (couleur principale, texte, bordures).'));
  }
  const metaPath = path.join(dir, 'docs', 'metadata.json');
  const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
  meta.brand = name;
  if (local) meta.local = true;
  meta.images = { cover: '../visuals/logos/logo-cover.svg', header: '../visuals/logos/logo-header.svg', footer: '../visuals/logos/logo-footer.svg', favicon: '../visuals/logos/favicon.png', mark: '../visuals/logos/mark.svg' };
  await fs.writeFile(metaPath, JSON.stringify(meta, null, 2) + '\n');
  const extra = {
    'visuals/logos/README.md': '# Logos\n\nGeneric logos written by Corral (a neutral mark and the name of the organization): replace them with yours, under the same names, or change the `images` key of `docs/metadata.json`.\n\n| File | Used for |\n|---|---|\n| `logo-cover.svg` | cover page of HTML and PDF documents |\n| `logo-header.svg` | running header |\n| `logo-footer.svg` | running footer |\n| `favicon.png` | icon of HTML pages and documentation sites |\n| `mark.svg`, `mark.png` | the mark alone |\n',
    'README.md': '# ' + (meta.brand || 'Organization') + ' assets\n\nThe assets pack of the documentation: templates, schemas, logos and brand guidelines. Corral reads it to create documents (`documentation/vX.Y/` of each repository) and to dress them up (HTML, PDF, sites). It is read, never changed, by the tools.\n\n| Folder | Content |\n|---|---|\n| `docs/metadata.json` | the index: templates (number → file), schemas, images |\n| `docs/md/` | the templates (`NN_Name.md`), with `[?…]` zones to fill and `[=…]` automatic zones |\n| `docs/md/schemas/` | the schemas inserted as figures (Mermaid) |\n| `docs/TEMPLATES.md` | the list of templates and what each is for |\n| `design/tokens.xml`, `design/themes.xml` | colors and fonts of the brand |\n| `visuals/logos/` | the logos (see its README) |\n\nAdd a template: write `docs/md/NN_Name.md` (blocks `<!-- corral:section:start … -->`, zones `[?…]`), then add it to `templates` in `docs/metadata.json` and to `docs/TEMPLATES.md`.\n',
    '.gitignore': 'node_modules/\n.DS_Store\n*.log\n.env\n.env.*\n!.env.example\n',
  };
  for (const [rel, text] of Object.entries(extra)) {
    const file = path.join(dir, rel);
    if (await exists(file)) continue;
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
    written.push(rel);
  }
  return written.sort();
}

// ---- documents of a repository -------------------------------------------------------------------------------------

async function versions(repoDir) {
  const root = path.join(repoDir, 'documentation');
  const entries = await fs.readdir(root).catch(() => []);
  return entries.filter(v => VERSION_RE.test(v)).sort(cmpVersion);
}

const titleOf = (text, file) => (/<!--auto:doc\.title-->([\s\S]*?)<!--\/auto-->/.exec(text)?.[1] || /^#\s+(.+)$/m.exec(text)?.[1] || path.basename(file, '.md')).trim();
const refOf = file => /^([A-Z][A-Z0-9]{1,7}-[A-Z0-9]+(?:-[A-Z0-9]+)*)(?=_|\.md$)/.exec(path.basename(file))?.[1] || '';

/** Every document of every version: { versions: [{ version, docs: [{ file, ref, title, left, total, problems }] }] }. */
async function listDocuments(repoDir) {
  const F = await fields(); const C = await core();
  const out = [];
  for (const v of await versions(repoDir)) {
    const folder = path.join(repoDir, 'documentation', v);
    const files = (await fs.readdir(folder).catch(() => [])).filter(f => DOC_FILE.test(f)).sort();
    const docs = [];
    for (const f of files) {
      const text = F.normalizeSource(await fs.readFile(path.join(folder, f), 'utf8'));
      const all = F.scanFields(text);
      const parsed = C.parseDocument(text);
      const findings = C.validateBlocks(parsed.items).filter(x => x.level === 'error');
      docs.push({ file: f, version: v, ref: refOf(f), title: titleOf(text, f), left: all.filter(x => x.flag === '?').length, auto: all.filter(x => x.flag === '=' && x.hint !== 'toc').length, blocks: C.blocksOf(parsed.items).length, problems: [...parsed.problems.map(p => (p.reason || 'problem') + (p.id ? ' · ' + p.id : '') + (p.line ? ' · line ' + p.line : '')), ...findings.map(x => x.msg)].slice(0, 5) });
    }
    out.push({ version: v, docs });
  }
  return { versions: out };
}

async function nextRef(repoDir, prefix = 'DOC') {
  const seen = new Map();
  for (const v of await versions(repoDir)) for (const f of await fs.readdir(path.join(repoDir, 'documentation', v)).catch(() => [])) {
    const m = /^([A-Z][A-Z0-9]{1,7})-(?:[A-Z]+-)?(\d+)(?:_|\.)/.exec(f);
    if (m) { const e = seen.get(m[1]) || { n: 0, max: 0, kinds: new Map() }; e.n++; e.max = Math.max(e.max, Number(m[2])); seen.set(m[1], e); }
  }
  const [p, e] = [...seen.entries()].sort((x, y) => y[1].n - x[1].n)[0] || [String(prefix).toUpperCase(), { max: 0 }];
  return p + '-' + String(e.max + 1).padStart(3, '0');
}

/**
 * The middle part of a reference by template of the pack: PREFIX-CODE-NNN (FLP-ARC-001). The codes of the public
 * documentation (27 to 34) are those the documentation sites sort by; 00 is the index page of a site.
 */
const TEMPLATE_CODES = {
  '01': 'SPC', '02': 'OPS', '03': 'SEC', '04': 'ARC', '05': 'DEV', '06': 'SUP', '07': 'FRM', '08': 'CHG', '09': 'TST',
  '10': 'PRJ', '11': 'IDX', '12': 'DAT', '13': 'DEC', '14': 'COM', '15': 'CMP', '16': 'BIL', '17': 'EDI', '18': 'PRS',
  '19': 'MKT', '20': 'BIZ', '21': 'VNT', '22': 'CRR', '23': 'RMP', '24': 'FIN', '25': 'RPT', '26': 'RHS',
  '27': '00', '28': 'GST', '29': 'GUI', '30': 'CPT', '31': 'REF', '32': 'FAQ', '33': 'CTB', '34': 'REL', blank: 'DOC',
};
const prefixOf = value => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);

/**
 * The next reference for a template: CORRAL_DOC_PREFIX (else the prefix most used in the repository, else `fallback`),
 * the code of the template, then the next free number for that prefix and code. Returns { ref, prefix, code }.
 */
async function refFor(repoDir, { prefix = '', template = 'blank', fallback = 'DOC' } = {}) {
  const counts = new Map(); const max = new Map();
  for (const v of await versions(repoDir)) for (const f of await fs.readdir(path.join(repoDir, 'documentation', v)).catch(() => [])) {
    const m = /^([A-Z][A-Z0-9]{1,7})-(?:([A-Z0-9]+)-)?(\d+)(?:_|\.)/.exec(f);
    if (!m) continue;
    counts.set(m[1], (counts.get(m[1]) || 0) + 1);
    const k = m[1] + '|' + (m[2] || '');
    max.set(k, Math.max(max.get(k) || 0, Number(m[3])));
  }
  let p = prefixOf(prefix) || [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || prefixOf(fallback) || 'DOC';
  if (!/^[A-Z]/.test(p) || p.length < 2) p = 'DOC';
  const code = TEMPLATE_CODES[String(template).padStart(2, '0')] || TEMPLATE_CODES[template] || 'DOC';
  const n = (max.get(p + '|' + code) || 0) + 1;
  return { ref: p + '-' + code + '-' + String(n).padStart(3, '0'), prefix: p, code };
}

/** The next reference of every template, for the "new document" form. */
async function refsFor(repoDir, keys, options = {}) {
  const out = {};
  for (const key of [...keys, 'blank']) out[key] = (await refFor(repoDir, { ...options, template: key })).ref;
  return out;
}

const BLANK = [
  '<!-- corral:section:start id="cover" type="cover" locked="true" order="0" after="" -->',
  '**[=doc.title]**', '', '| | |', '|---|---|', '| **Référence** | [=doc.ref] |', '| **Version** | [=doc.version] |', '| **Date** | [=doc.date] |', '| **Propriétaire** | [=doc.owner] |', '| **Statut** | [=doc.status] |',
  '<!-- corral:section:end id="cover" -->', '',
  '<!-- corral:section:start id="sec-1" type="section" title="Introduction" level="1" order="1" after="cover" -->',
  '# 1. Introduction', '', '[?Objet et contexte du document]',
  '<!-- corral:section:end id="sec-1" -->', '',
].join('\n');

/**
 * Creates one document in documentation/<version>/ from a template of the pack (`key`) or the blank base.
 * `facts` are the automatic values known by the caller (org, repo, owner, product.*, git.*…).
 */
async function createDocument({ repoDir, pack, key = 'blank', ref, title, version = 'v0.1', facts = {} }) {
  const F = await fields();
  if (!REF_RE.test(String(ref))) throw Error('Invalid reference: ' + ref + ' (expected PREFIX-NNN, capitals, digits, dashes)');
  if (!VERSION_RE.test(version)) throw Error('Invalid version: ' + version + ' (expected v0.1)');
  let source, baseName, label = '';
  if (key === 'blank') { source = BLANK; baseName = 'Document'; } else {
    if (!pack) throw Error('No assets pack: create one, or start from a blank document.');
    const { meta, base } = await loadPack(pack);
    const rel = meta.templates?.[key];
    if (typeof rel !== 'string') throw Error('Template ' + key + ' is not in metadata.json');
    source = F.normalizeSource(await fs.readFile(path.join(base, rel), 'utf8'));
    baseName = path.basename(rel, '.md').replace(/^\d+_/, '').replace(/[^\w.-]+/g, '_');
    label = labelsFromIndex(await fs.readFile(path.join(base, 'TEMPLATES.md'), 'utf8').catch(() => ''))[key]?.label || coverLabel(source);
  }
  const outPath = path.join(repoDir, 'documentation', version, ref + '_' + baseName + '_' + version + '.md');
  if (await exists(outPath)) throw Error('This document already exists: ' + path.relative(repoDir, outPath));
  const name = title || [facts['product.name'] || facts.repo, label].filter(Boolean).join(', ');
  const values = F.autoValues({ title: name, ref, version, owner: facts.owner, org: facts.org, repo: facts.repo, sheet: facts.sheet, log: facts.log, facts: facts.extra });
  const { text, unknown } = F.resolveAuto(source, values);
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, text, { flag: 'wx' });
  return { file: path.relative(repoDir, outPath), left: F.unfilled(text).length, unknown };
}

/** Resolves `rel` (documentation/vX.Y/FILE.md) inside the repository, refusing anything else. */
function docPath(repoDir, rel) {
  const parts = String(rel).split(/[\\/]/);
  if (parts.length !== 3 || parts[0] !== 'documentation' || !VERSION_RE.test(parts[1]) || !DOC_FILE.test(parts[2])) throw Error('Not a document path: ' + rel);
  return path.join(repoDir, ...parts);
}

/** The zones of one document, with where they are (section, line) and the revision the client must send back. */
async function readFields(repoDir, rel) {
  const F = await fields();
  const text = F.normalizeSource(await fs.readFile(docPath(repoDir, rel), 'utf8'));
  const lines = text.split('\n');
  const sectionAt = [];
  let current = { id: '', title: '' };
  lines.forEach((l, i) => {
    const m = /<!--\s*corral:(section|schema):start\s+([^>]*)-->/.exec(l);
    if (m) {
      const attr = k => new RegExp(k + '="([^"]*)"').exec(m[2])?.[1] || '';
      current = { id: attr('id'), title: attr('title') || attr('caption') || (m[1] === 'schema' ? attr('ref') : '') };
      if (attr('type') === 'cover') current.title = 'Page de garde';
    }
    sectionAt[i] = current;
  });
  const all = F.scanFields(text);
  const zones = all.filter(f => f.flag === '?').map(f => {
    const s = sectionAt[f.line - 1] || {};
    const line = lines[f.line - 1] || '';
    const context = line.replace(/\[\?[^\]]*\]/g, '…').replace(/<!--auto:[\w.-]+-->([\s\S]*?)<!--\/auto-->/g, '$1').replace(/[*_`#|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
    return { k: f.k, hint: f.hint, kind: f.kind, choices: f.choices || [], section: s.title || s.id || '', block: s.id || '', line: f.line, inFence: f.inFence, lang: f.lang, table: f.table, context: context === '…' ? '' : context };
  });
  const autos = [...F.autoZones(text), ...all.filter(f => f.flag === '=' && f.hint !== 'toc').map(f => ({ key: f.hint, value: null }))];
  return { file: rel, title: titleOf(text, rel), revision: revisionOf(text), zones, autos, total: zones.length };
}

/**
 * Fills zones: `values` maps the rank `k` of a zone (as readFields gave it) to { hint, value }. Refused when the file
 * changed since `revision` (another editor, the CLI), so a value never lands in the wrong zone.
 */
async function fillZones(repoDir, rel, revision, values) {
  const F = await fields();
  const file = docPath(repoDir, rel);
  const text = F.normalizeSource(await fs.readFile(file, 'utf8'));
  if (revisionOf(text) !== revision) throw Object.assign(Error('The document changed since it was opened: reload it before filling.'), { code: 'STALE' });
  const { text: next, filled } = F.fillFields(text, f => {
    const v = values[f.k];
    if (!v || v.hint !== f.hint || typeof v.value !== 'string' || !v.value.trim()) return undefined;
    return v.value.trim();
  });
  if (!filled) return { filled: 0, left: F.unfilled(text).length, revision };
  await fs.writeFile(file, next);
  return { filled, left: F.unfilled(next).length, revision: revisionOf(next) };
}

/** Resolves and refreshes the automatic zones (status, date, product facts…). */
async function refreshAuto(repoDir, rel, values) {
  const F = await fields();
  const file = docPath(repoDir, rel);
  const text = F.normalizeSource(await fs.readFile(file, 'utf8'));
  const r = F.resolveAuto(text, values, { refresh: true });
  if (r.changed) await fs.writeFile(file, r.text);
  return { changed: r.changed, unknown: r.unknown };
}

/** Copies every document of `from` to the next minor version (an existing version is never overwritten). */
async function newVersion(repoDir, from) {
  const F = await fields();
  if (!VERSION_RE.test(from)) throw Error('Invalid version: ' + from);
  const all = await versions(repoDir);
  const [maj, min] = from.slice(1).split('.').map(Number);
  let to = 'v' + maj + '.' + (min + 1);
  while (all.includes(to)) { const n = Number(to.split('.')[1]) + 1; to = 'v' + maj + '.' + n; }
  const src = path.join(repoDir, 'documentation', from), dst = path.join(repoDir, 'documentation', to);
  await fs.mkdir(dst, { recursive: false });
  const copied = [];
  for (const f of (await fs.readdir(src)).filter(x => DOC_FILE.test(x))) {
    const name = f.replace(new RegExp('_' + from.replace('.', '\\.') + '\\.md$'), '_' + to + '.md');
    const text = F.normalizeSource(await fs.readFile(path.join(src, f), 'utf8'));
    const { text: next } = F.resolveAuto(text, { 'doc.version': to.slice(1), 'doc.date': F.fmtDate() }, { refresh: true, keys: ['doc.version', 'doc.date'] });
    await fs.writeFile(path.join(dst, name), next, { flag: 'wx' });
    copied.push(name);
  }
  // the images and other files next to the documents go with them
  const assets = path.join(src, 'assets');
  if (await exists(assets)) await fs.cp(assets, path.join(dst, 'assets'), { recursive: true, errorOnExist: false });
  return { version: to, copied, renamed: Object.fromEntries((await fs.readdir(src)).filter(x => DOC_FILE.test(x)).map(f => [f, f.replace(new RegExp('_' + from.replace('.', '\\.') + '\\.md$'), '_' + to + '.md')])) };
}

/** The version a new version of `from` would get (without creating it). */
async function nextVersionOf(repoDir, from) {
  const all = await versions(repoDir);
  const [maj, min] = from.slice(1).split('.').map(Number);
  let n = min + 1;
  while (all.includes('v' + maj + '.' + n)) n++;
  return 'v' + maj + '.' + n;
}

/**
 * The history of the documents of a version: documentation/vX.Y/CHANGES.md, one entry per save, the changed blocks
 * with their diff. `entry`: { ref, title, file, author, from, changes: [{ id, title, before, after }] }.
 */
async function recordChanges(repoDir, version, entry) {
  const D = require('./textdiff.cjs');
  const file = path.join(repoDir, 'documentation', version, 'CHANGES.md');
  const blocks = entry.changes.map(c => { const d = D.unified(c.before || '', c.after || ''); const st = D.stats(c.before || '', c.after || ''); return d ? '### ' + (c.title || c.id) + ' (+' + st.added + ' −' + st.removed + ')\n\n```diff\n' + d.replace(/```/g, '`\u200b``') + '\n```\n' : ''; }).filter(Boolean);
  if (!blocks.length) return null;
  const head = (await exists(file)) ? '' : '# Modifications des documents · ' + version + '\n\nÉcrit par Corral à chaque enregistrement : les blocs modifiés et leur différence.\n';
  const when = new Date().toISOString().replace('T', ' ').slice(0, 16);
  const text = head + '\n## ' + when + ' · ' + entry.ref + ' · ' + entry.title + '\n\n' + [entry.author, entry.from ? 'depuis ' + entry.from : '', '`' + entry.file + '`'].filter(Boolean).join(' · ') + '\n\n' + blocks.join('\n');
  await fs.appendFile(file, text);
  return file;
}

/** Inserts a schema of the pack after a block (its title becomes the caption, its template footer is dropped). */
async function insertSchema(repoDir, rel, pack, schemaId, afterId) {
  const F = await fields(); const C = await core();
  const { meta, base } = await loadPack(pack);
  const info = meta.schemas?.[schemaId];
  if (!info?.md) throw Error('Schema ' + schemaId + ' is not in metadata.json');
  const source = F.normalizeSource(await fs.readFile(path.join(base, info.md), 'utf8'));
  const caption = (/^#\s+(.+)$/m.exec(source)?.[1] || schemaId).trim();
  const body = source.replace(/^#\s+.+\n/m, '').replace(/\n-{3,}\s*\n[\s\S]*$/, '\n').trim();
  const file = docPath(repoDir, rel);
  const text = F.normalizeSource(await fs.readFile(file, 'utf8'));
  const parsed = C.parseDocument(text);
  const ids = new Set(C.blocksOf(parsed.items).map(b => b.id));
  if (!ids.has(afterId)) throw Error('Unknown block: ' + afterId);
  let n = 1; while (ids.has('fig-' + n)) n++;
  const block = C.newSchemaBlock({ id: 'fig-' + n, ref: schemaId, body: '\n' + body + '\n', after: afterId, caption });
  const r = C.insertBlock(parsed.items, block, afterId);
  if (!r.ok) throw Error('Cannot insert the schema: ' + r.reason);
  const next = C.serialize(C.tidy(C.relink(parsed.items)));
  await fs.writeFile(file, next);
  return { id: 'fig-' + n, caption };
}

/** The blocks of a document (for "insert after"): [{ id, title, kind, locked }]. */
async function blocks(repoDir, rel) {
  const F = await fields(); const C = await core();
  const text = F.normalizeSource(await fs.readFile(docPath(repoDir, rel), 'utf8'));
  return C.blocksOf(C.parseDocument(text).items).map(b => ({ id: b.id, title: b.title || b.caption || b.id, kind: b.kind, locked: !!b.locked }));
}

// ---- the editor: blocks as they are, written back one by one ---------------------------------------------------------

const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp' };

/** The images of the folder that a text shows, as data (at most 2 MB each, 12 MB in all), and nothing from outside `root`. */
async function imagesIn(text, folder, root) {
  const images = {};
  let left = 12 * 1024 * 1024;
  for (const m of text.matchAll(/!\[[^\]]*\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)|<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    const src = m[1] || m[2];
    if (Object.hasOwn(images, src) || /^(?:[a-z]+:|\/\/|#)/i.test(src)) continue;
    let at; try { at = path.resolve(folder, decodeURI(src.replace(/[?#].*$/, ''))); } catch { continue; }
    const type = IMAGE_TYPES[path.extname(at).toLowerCase()], rel = path.relative(root, at);
    if (!type || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    const st = await fs.stat(at).catch(() => null);
    if (st?.isFile() && st.size <= Math.min(left, 2 * 1024 * 1024)) { left -= st.size; images[src] = 'data:' + type + ';base64,' + (await fs.readFile(at)).toString('base64'); }
  }
  return images;
}
/** A Markdown file of the workspace, to be read as a page: { text, images, modified }. */
async function readPage(root, file) {
  if (!/\.(?:md|markdown)$/i.test(file)) throw Error('A Markdown file is expected.');
  const st = await fs.stat(file);
  if (st.size > 2 * 1024 * 1024) throw Error('This file is too large to be shown as a page.');
  const text = (await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  return { text, images: await imagesIn(text, path.dirname(file), root), modified: st.mtime.toISOString() };
}

/**
 * A document for the editor: { file, revision, blocks: [{ id, kind, type, title, level, locked, audience, caption, ref, body }],
 * images: { relative path → data URI } } (the images it shows, read from its folder, at most 2 MB each).
 */
async function readSource(repoDir, rel) {
  const F = await fields(); const C = await core();
  const file = docPath(repoDir, rel);
  const text = F.normalizeSource(await fs.readFile(file, 'utf8'));
  const parsed = C.parseDocument(text);
  const blocks = C.blocksOf(parsed.items).map(b => ({ id: b.id, kind: b.kind, type: b.type || '', title: b.title || '', level: b.level || '', locked: !!b.locked, audience: b.extra?.audience || '', caption: b.caption || '', ref: b.ref || '', size: b.size || '', align: b.align || '', body: b.body }));
  const images = {};
  const folder = path.dirname(file);
  for (const m of text.matchAll(/!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const src = m[1];
    if (images[src] || /^(?:[a-z]+:|\/\/|#)/i.test(src)) continue;
    const at = path.resolve(folder, decodeURI(src));
    const type = IMAGE_TYPES[path.extname(at).toLowerCase()];
    if (!type || path.relative(repoDir, at).startsWith('..')) continue;
    const st = await fs.stat(at).catch(() => null);
    if (st?.isFile() && st.size <= 2 * 1024 * 1024) images[src] = 'data:' + type + ';base64,' + (await fs.readFile(at)).toString('base64');
  }
  return { file: rel, revision: revisionOf(text), blocks, images, problems: parsed.problems.length };
}

/**
 * Writes the edited blocks: `changes` = { id: { body?, title?, caption?, audience? } }. Locked blocks (the cover) keep
 * their body; the document must not have changed since `revision` was read. The markers and the order are rebuilt.
 */
async function saveBlocks(repoDir, rel, revision, changes) {
  const F = await fields(); const C = await core();
  const file = docPath(repoDir, rel);
  const text = F.normalizeSource(await fs.readFile(file, 'utf8'));
  if (revision && revisionOf(text) !== revision) throw Error('The document changed on disk meanwhile: reload it before saving.');
  const parsed = C.parseDocument(text);
  const byId = new Map(C.blocksOf(parsed.items).map(b => [b.id, b]));
  let changed = 0;
  for (const [id, c] of Object.entries(changes || {})) {
    const b = byId.get(id);
    if (!b) throw Error('Unknown block: ' + id);
    if (typeof c.body === 'string' && !b.locked) { const body = c.body.replace(/\r\n/g, '\n').replace(/<!--\s*corral:/g, '<!-- corral-'); const clean = body.replace(/^\n+/, '').replace(/\s+$/, ''); if (clean !== b.body.replace(/^\n+/, '').replace(/\s+$/, '')) { b.body = clean; changed++; } }
    if (typeof c.title === 'string' && b.kind === 'section' && b.type !== 'cover') { b.title = c.title.replace(/["\n]/g, ' ').slice(0, 120); changed++; }
    if (typeof c.caption === 'string' && b.kind === 'schema') { b.caption = c.caption.replace(/["\n]/g, ' ').slice(0, 160); changed++; }
    if (typeof c.audience === 'string' && ['', 'team', 'internal', 'audit'].includes(c.audience)) { b.extra = { ...(b.extra || {}) }; if (c.audience) b.extra.audience = c.audience; else delete b.extra.audience; changed++; }
  }
  if (!changed) return { changed: 0, revision: revisionOf(text) };
  const next = C.serialize(C.tidy(C.relink(parsed.items)));
  const problems = C.validateBlocks(C.parseDocument(next).items).filter(x => x.level === 'error');
  if (problems.length) throw Error('The edit would break the document: ' + problems.map(x => x.msg).join(' · '));
  await fs.writeFile(file, next);
  return { changed, revision: revisionOf(next) };
}

/** A new block after `afterId`: a section (title, body) or a schema (Mermaid source and caption). Returns { id }. */
async function addBlock(repoDir, rel, afterId, { kind = 'section', title = '', body = '', caption = '' } = {}) {
  const F = await fields(); const C = await core();
  const file = docPath(repoDir, rel);
  const parsed = C.parseDocument(F.normalizeSource(await fs.readFile(file, 'utf8')));
  const ids = new Set(C.blocksOf(parsed.items).map(b => b.id));
  if (!ids.has(afterId)) throw Error('Unknown block: ' + afterId);
  const prefix = kind === 'schema' ? 'fig-' : 'sec-';
  let n = 1; while (ids.has(prefix + n)) n++;
  const id = prefix + n;
  const block = kind === 'schema'
    ? C.newSchemaBlock({ id, ref: 'custom', body: '\n' + (body || '```mermaid\nflowchart LR\n  A[Start] --> B[End]\n```') + '\n', after: afterId, caption: caption || 'Schéma' })
    : { kind: 'section', id, type: 'section', title: (title || 'Nouvelle section').replace(/["\n]/g, ' '), level: '1', locked: false, after: afterId, order: 0, body: (body || '## ' + (title || 'Nouvelle section') + '\n\n[?Contenu de la section]'), valid: true, reason: null, line: -1, extra: {} };
  const r = C.insertBlock(parsed.items, block, afterId);
  if (!r.ok) throw Error('Cannot insert the block: ' + r.reason);
  await fs.writeFile(file, C.serialize(C.tidy(C.relink(parsed.items))));
  return { id };
}

/** Removes a block that is not locked. */
async function dropBlock(repoDir, rel, id) {
  const F = await fields(); const C = await core();
  const file = docPath(repoDir, rel);
  const parsed = C.parseDocument(F.normalizeSource(await fs.readFile(file, 'utf8')));
  const r = C.removeBlock(parsed.items, id);
  if (!r.ok) throw Error(r.reason === 'locked' ? 'This block is locked.' : 'Unknown block: ' + id);
  await fs.writeFile(file, C.serialize(C.tidy(C.relink(parsed.items))));
  return { id };
}

/** Copies an image next to the document (documentation/vX.Y/assets/), under a safe, unused name. Returns { rel, data }. */
async function addImage(repoDir, rel, source) {
  const type = IMAGE_TYPES[path.extname(source).toLowerCase()];
  if (!type) throw Error('Images: PNG, JPEG, GIF, SVG or WebP.');
  const st = await fs.stat(source);
  if (!st.isFile() || st.size > 10 * 1024 * 1024) throw Error('The image must be a file of at most 10 MB.');
  const folder = path.join(path.dirname(docPath(repoDir, rel)), 'assets');
  await fs.mkdir(folder, { recursive: true });
  const base = path.basename(source).replace(/[^\w.-]+/g, '-').replace(/^-+/, '') || 'image' + path.extname(source);
  let name = base; let n = 1;
  while (await exists(path.join(folder, name))) name = base.replace(/(\.[^.]+)$/, '-' + (++n) + '$1');
  await fs.copyFile(source, path.join(folder, name));
  const data = st.size <= 2 * 1024 * 1024 ? 'data:' + type + ';base64,' + (await fs.readFile(path.join(folder, name))).toString('base64') : '';
  return { rel: 'assets/' + name, data };
}

/** Moves a document to `backupDir` (never deleted). */
async function removeDocument(repoDir, rel, backupDir) {
  const file = docPath(repoDir, rel);
  await fs.mkdir(backupDir, { recursive: true });
  const to = path.join(backupDir, rel.split(/[\\/]/).slice(1).join('_').replace(/\.md$/, '') + '_' + new Date().toISOString().replace(/[:.]/g, '-') + '.md');
  await fs.copyFile(file, to);
  await fs.rm(file);
  return { backup: to };
}

module.exports = { packCandidates, findPack, packStatus, scaffoldPack, listDocuments, nextRef, refFor, refsFor, TEMPLATE_CODES, nextVersionOf, recordChanges, createDocument, readFields, fillZones, refreshAuto, newVersion, insertSchema, blocks, readSource, readPage, saveBlocks, addBlock, dropBlock, addImage, removeDocument, docPath, revisionOf, labelsFromIndex, VERSION_RE, REF_RE };
