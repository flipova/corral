'use strict';
/**
 * The consolidated documentation of a repository, as the CLI lays it out under the output folder
 * (<starter>/.corral/out, or CORRAL_OUT):
 *
 *   .corral/out/docs/<repo>/README.md      every document of the version, assembled (GitHub reads it)
 *                          README.html    the same, dressed with the brand of the assets pack
 *                          README.pdf     printed by Chrome or Edge, when asked and available
 *                          docs.css, assets/ (logos), index.json
 *   .corral/out/docs/INDEX.md               one line per repository
 *
 * The audience filters the blocks and the redaction pass masks tokens, keys and e-mails (and internal URLs in
 * public). The sources in documentation/vX.Y/ are never changed.
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { promisify } = require('node:util');
const exec = promisify(require('node:child_process').execFile);

const KINDS = {
  docs: 'consolidated documentation, by repository',
  reports: 'reports (conformity, audits)',
  backups: 'safety copies (vault, removed documents)',
  sketches: 'notes',
  security: 'security scan files',
  state: 'small machine state',
};
const exists = p => fs.access(p).then(() => true, () => false);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The brand of the pack: colors (light theme), fonts (tokens.xml, and the font files of the pack) and name. */
async function brand(pack) {
  const out = { primary: '#2F727E', text: '#181C21', muted: '#535C66', name: '', font: '', heading: '', fontFiles: [] };
  if (!pack) return out;
  const themes = await fs.readFile(path.join(pack, 'design', 'themes.xml'), 'utf8').catch(() => '');
  const tokens = await fs.readFile(path.join(pack, 'design', 'tokens.xml'), 'utf8').catch(() => '');
  const light = /<theme id="light"[\s\S]*?<\/theme>/.exec(themes)?.[0] || '';
  const role = id => /\$ref\.tokens\.color\.([\w.]+)/.exec(new RegExp('<role id="' + id + '">[\\s\\S]*?</role>').exec(light)?.[0] || '')?.[1];
  const value = id => (id && new RegExp('<value id="' + id.replace(/\./g, '\\.') + '">(#[0-9a-fA-F]{3,8})</value>').exec(tokens)?.[1]) || null;
  out.primary = value(role('primary')) || out.primary;
  out.text = value(role('foreground')) || out.text;
  out.muted = value(role('muted-foreground')) || out.muted;
  // a font family usable as is (not a CSS variable of another stylesheet), checked to stay a plain list
  const family = id => { const v = new RegExp('<value id="' + id + '">[\\s\\S]*?<web>([^<]+)</web>').exec(tokens)?.[1]?.trim(); return v && !/var\(|[;{}<>]/.test(v) ? v : ''; };
  out.font = family('body') || family('sans') || family('system');
  out.heading = family('heading') || out.font;
  const meta = await fs.readFile(path.join(pack, 'docs', 'metadata.json'), 'utf8').then(JSON.parse).catch(() => null);
  out.name = typeof meta?.brand === 'string' ? meta.brand : '';
  const fontsDir = path.resolve(pack, 'docs', typeof meta?.folders?.fonts === 'string' ? meta.folders.fonts : '../fonts');
  if (!path.relative(pack, fontsDir).startsWith('..')) {
    for (const f of (await fs.readdir(fontsDir).catch(() => [])).filter(f => /\.(woff2?|ttf|otf)$/i.test(f)).slice(0, 24)) {
      const base = f.replace(/\.[^.]+$/, '');
      const weight = /thin/i.test(base) ? 100 : /extralight|ultralight/i.test(base) ? 200 : /light/i.test(base) ? 300 : /medium/i.test(base) ? 500 : /semibold|demibold/i.test(base) ? 600 : /extrabold|ultrabold/i.test(base) ? 800 : /black|heavy/i.test(base) ? 900 : /bold/i.test(base) ? 700 : 400;
      const family = base.replace(/[-_ ]?(thin|extralight|ultralight|light|regular|book|medium|semibold|demibold|extrabold|ultrabold|bold|black|heavy)?[-_ ]?(italic|oblique)?$/i, '').replace(/[^\w -]/g, '') || base;
      out.fontFiles.push({ file: path.join(fontsDir, f), name: f, family, weight, italic: /italic|oblique/i.test(base) });
    }
  }
  return out;
}

/** How each audience is announced, on the cover and in the running header and footer. */
const AUDIENCES = {
  public: { fr: 'Public', en: 'Public', note: { fr: 'Diffusion libre.', en: 'Free to share.' } },
  team: { fr: 'Diffusion équipe', en: 'Team', note: { fr: 'Réservé aux équipes du projet.', en: 'For the project teams.' } },
  internal: { fr: 'Interne', en: 'Internal', note: { fr: 'Usage interne : ne pas diffuser hors de l’organisation.', en: 'Internal use: do not share outside the organization.' } },
  audit: { fr: 'Confidentiel · audit', en: 'Confidential · audit', note: { fr: 'Document de contrôle : diffusion restreinte aux auditeurs.', en: 'Control document: restricted to auditors.' } },
};
const cssString = s => '"' + String(s).replace(/[\\"]/g, '\\$&').replace(/[\r\n]+/g, ' ') + '"';

/** The stylesheet: the brand on screen and on paper (cover, table of contents, running header and footer, page numbers). */
const css = (b, { header = '', footer = '', label = '' } = {}) => `${b.fontFiles.map(f => `@font-face{font-family:${cssString(f.family)};src:url("assets/fonts/${encodeURI(f.name)}");font-weight:${f.weight};font-style:${f.italic ? 'italic' : 'normal'};font-display:swap}`).join('\n')}
:root{--primary:${b.primary};--text:${b.text};--muted:${b.muted};--font:${b.font || 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif'};--heading:${b.heading || b.font || 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif'}}
*{box-sizing:border-box}body{margin:0;background:#fff;color:var(--text);font:11pt/1.6 var(--font)}
main{max-width:860px;margin:0 auto;padding:40px 28px 80px}
h1,h2,h3,h4{font-family:var(--heading);color:var(--primary);line-height:1.3;break-after:avoid}h1{font-size:1.7em}h2{font-size:1.3em;margin-top:1.6em}
a{color:var(--primary)}table{border-collapse:collapse;width:100%;margin:1em 0}th,td{border:1px solid #d9d9e3;padding:6px 9px;text-align:left;vertical-align:top}
th{background:color-mix(in srgb,var(--primary) 8%,#fff)}tr:nth-child(even) td{background:color-mix(in srgb,var(--primary) 3%,#fff)}tr{break-inside:avoid}
pre,code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.92em}pre{background:#f6f6fa;border:1px solid #e3e3ec;border-radius:6px;padding:10px 12px;white-space:pre-wrap}
/* a diagram is measured in the font of the body: it is drawn in the same one, or its words are cut at the edge of their box */
pre.mermaid{background:none;border:0;padding:0;text-align:center;white-space:normal;font:16px/1.5 var(--font)}pre.mermaid:not([data-processed]){white-space:pre}
pre.mermaid svg{max-width:100%;height:auto}pre.mermaid foreignObject{overflow:visible}pre.mermaid svg *{font-family:var(--font)}
/* one thing wider than the sheet and the browser prints every page smaller: long words and addresses are broken */
td,th,p,li{overflow-wrap:break-word}pre,code{overflow-wrap:anywhere}
blockquote{margin:1em 0;padding:4px 14px;border-left:3px solid var(--primary);color:var(--muted)}figure{margin:1.4em 0;break-inside:avoid}figcaption{color:var(--muted);font-size:.9em}
img{max-width:100%}
/* cover */
.cover{min-height:92vh;display:flex;flex-direction:column;justify-content:space-between;padding:8vh 0 4vh;break-after:page}
.cover .logo img{max-height:84px;max-width:60%}
.cover h1{font-size:2.4em;margin:0 0 .3em;color:var(--primary)}.cover .sub{font-size:1.15em;color:var(--muted);margin:0}
.cover dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 18px;margin:0;font-size:.95em}.cover dt{color:var(--muted)}.cover dd{margin:0}
.cover .class{display:inline-block;border:1.5px solid var(--primary);color:var(--primary);border-radius:4px;padding:3px 10px;font-weight:600;letter-spacing:.02em}
.cover .note{color:var(--muted);font-size:.9em;margin:.6em 0 0}
.cover .bar{height:6px;background:var(--primary);border-radius:3px;margin-top:24px}
/* table of contents */
.toc{break-after:page}.toc h2{margin-top:0}.toc ol{list-style:none;padding:0;margin:0}.toc li{margin:0}
.toc a{display:flex;gap:10px;color:var(--text);text-decoration:none;padding:5px 0;border-bottom:1px dotted #d9d9e3}.toc a .ref{color:var(--primary);font-weight:600;min-width:7.5em}
.toc ol ol{padding-left:7.5em}.toc ol ol a{font-size:.93em;color:var(--muted);border-bottom:0;padding:2px 0}
.toc .left{margin-left:auto;color:var(--muted);font-size:.85em}
/* documents */
.doc{break-before:page;padding-top:4px}.doc:first-of-type{break-before:auto}
.doc-cover{border-bottom:2px solid var(--primary);margin:0 0 28px;padding:0 0 18px}.doc-cover img{max-height:48px;margin:0 0 12px}
.control{break-before:page}.control td.n{text-align:right}
header.site{display:flex;align-items:center;gap:12px;border-bottom:1px solid #e3e3ec;padding:14px 28px}header.site img{height:28px}header.site span{color:var(--muted)}header.site .class{margin-left:auto;color:var(--primary);font-weight:600}
@page{size:A4;margin:20mm 16mm 18mm;
 @top-left{content:${cssString(header)};font:8.5pt var(--font);color:${b.muted}}
 @top-right{content:${cssString(label)};font:600 8.5pt var(--font);color:${b.primary}}
 @bottom-left{content:${cssString(footer)};font:8.5pt var(--font);color:${b.muted}}
 @bottom-right{content:counter(page) " / " counter(pages);font:8.5pt var(--font);color:${b.muted}}}
@page:first{@top-left{content:none}@top-right{content:none}@bottom-left{content:none}@bottom-right{content:none}}
@media print{header.site{display:none}main{max-width:none;padding:0 1px}.cover{min-height:250mm}a{text-decoration:none}pre.mermaid{break-inside:avoid}pre.mermaid svg{max-height:215mm}}`;

/** The pack's logos (metadata images), copied into assets/: { cover, header, favicon } relative paths. */
async function copyLogos(pack, assetsDir) {
  const out = {};
  if (!pack) return out;
  const meta = await fs.readFile(path.join(pack, 'docs', 'metadata.json'), 'utf8').then(JSON.parse).catch(() => null);
  for (const [k, rel] of Object.entries(meta?.images || {})) {
    if (typeof rel !== 'string') continue;
    const from = path.join(pack, 'docs', rel);
    if (!await exists(from)) continue;
    await fs.mkdir(assetsDir, { recursive: true });
    const name = k + path.extname(from);
    await fs.copyFile(from, path.join(assetsDir, name));
    out[k] = 'assets/' + name;
  }
  return out;
}

/** Chrome or Edge prints the HTML (with its css and assets) to PDF. */
async function printPdf(htmlFile, pdfFile, scripts = false) {
  const candidates = process.platform === 'win32'
    ? ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe']
    : ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  const browser = (process.env.CORRAL_CHROME && await exists(process.env.CORRAL_CHROME) && process.env.CORRAL_CHROME) || (await Promise.all(candidates.map(async c => (await exists(c) ? c : null)))).find(Boolean);
  if (!browser) throw Error('PDF needs Chrome or Edge (or CORRAL_CHROME). The HTML is written.');
  const profile = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'corral-pdf-'));
  try {
    await exec(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-networking', '--user-data-dir=' + profile, '--no-pdf-header-footer', ...(scripts ? ['--virtual-time-budget=15000', '--run-all-compositor-stages-before-draw'] : []), '--print-to-pdf=' + pdfFile, pathToFileURL(htmlFile).href], { timeout: 90000, windowsHide: true });
    const head = await fs.readFile(pdfFile).then(b => b.subarray(0, 5).toString(), () => '');
    if (head !== '%PDF-') throw Error('PDF generation failed.');
  } finally { await fs.rm(profile, { recursive: true, force: true, maxRetries: 3 }); }
}

/** Images of the documents (relative paths in documentation/vX.Y/), copied next to the output; the HTML points to the copies. */
async function copyImages(html, folder, repoDir, outDir) {
  const seen = new Map();
  const found = [...html.matchAll(/<img src="([^"]+)"/g)].map(m => m[1]);
  for (const src of found) {
    if (seen.has(src) || /^(?:[a-z]+:|\/\/|#)/i.test(src)) continue;
    const from = path.resolve(folder, decodeURI(src.replace(/&amp;/g, '&')));
    if (path.relative(repoDir, from).startsWith('..') || !/\.(png|jpe?g|gif|svg|webp)$/i.test(from) || !await exists(from)) continue;
    const name = 'media/' + path.relative(folder, from).split(path.sep).join('/').replace(/^(\.\.\/)+/, '');
    await fs.mkdir(path.dirname(path.join(outDir, name)), { recursive: true });
    await fs.copyFile(from, path.join(outDir, name));
    seen.set(src, name);
  }
  let out = html;
  for (const [src, name] of seen) out = out.split('<img src="' + src + '"').join('<img src="' + name + '"');
  return { html: out, files: [...seen.values()] };
}

// the fonts first, every weight a diagram uses: measured before they arrive, its words would not fit their boxes
const FONTS_READY = '(document.fonts?Promise.all(["400","600","700"].map(function(w){return document.fonts.load(w+" 16px "+getComputedStyle(document.body).fontFamily).catch(function(){})})):Promise.resolve())';
const MERMAID = path.join(__dirname, '..', 'media', 'vendor', 'mermaid.min.js');

/**
 * Assembles documents of a repository into `outRoot/docs/<repo>/` as one complete document: a cover dressed with the
 * brand (logo, organization, title, version, date, audience and what it allows), a table of contents with links to
 * every document and its sections, the documents (one per page on paper), and for internal and audit readers a
 * document control table (zones still to fill, sources). On paper: running header and footer, page numbers.
 * The audience decides what is in it: blocks marked for a higher audience are left out, secrets masked, and for the
 * public the internal addresses too. `files` limits it to some documents (one for a single export); `name` is the
 * base name of the output files (README by default).
 * Returns { dir, files, documents, left, version, pdfError, main }.
 */
async function consolidate({ repoDir, repo, outRoot, pack, audience = 'internal', version, pdf = false, title, files: only, name = 'README', lang = 'fr', org = '' }) {
  const core = await import('../services/docs-core.mjs');
  const render = await import('../services/docs-render.mjs');
  const fields = await import('../services/docs-fields.mjs');
  if (!Object.hasOwn(render.AUDIENCE_LEVEL, audience)) throw Error('Unknown audience: ' + audience);
  if (!/^[\w.-]{1,80}$/.test(name)) throw Error('Invalid output name.');
  const L = (fr, en) => (lang === 'fr' ? fr : en);
  const root = path.join(repoDir, 'documentation');
  const versions = (await fs.readdir(root).catch(() => [])).filter(v => /^v\d+\.\d+$/.test(v)).sort((a, b) => { const [a1, a2] = a.slice(1).split('.').map(Number); const [b1, b2] = b.slice(1).split('.').map(Number); return a1 - b1 || a2 - b2; });
  const ver = version || versions.at(-1);
  if (!ver) throw Error('No document in documentation/ yet.');
  const folder = path.join(root, ver);
  let files = (await fs.readdir(folder)).filter(f => /^[A-Z][A-Z0-9]{1,7}-.+\.md$/.test(f)).sort();
  if (only?.length) files = files.filter(f => only.includes(f));
  if (!files.length) throw Error('No document in documentation/' + ver + '.');
  const dir = path.join(outRoot, 'docs', repo);
  await fs.mkdir(dir, { recursive: true });
  const logos = await copyLogos(pack, path.join(dir, 'assets'));
  const colors = await brand(pack);
  for (const f of colors.fontFiles) { await fs.mkdir(path.join(dir, 'assets', 'fonts'), { recursive: true }); await fs.copyFile(f.file, path.join(dir, 'assets', 'fonts', f.name)); }
  const docs = [];
  let left = 0;
  for (const f of files) {
    const text = fields.normalizeSource(await fs.readFile(path.join(folder, f), 'utf8'));
    const parsed = core.parseDocument(text);
    for (const b of core.blocksOf(parsed.items)) b.body = core.redact(b.body, audience);
    const ref = /^([A-Z][A-Z0-9]{1,7}-[A-Z0-9-]+?)(?:_|\.md$)/.exec(f)?.[1] || f.replace(/\.md$/, '');
    const docTitle = core.redact((/<!--auto:doc\.title-->([\s\S]*?)<!--\/auto-->/.exec(text)?.[1] || /^#\s+(.+)$/m.exec(text)?.[1] || ref).trim(), audience);
    const status = (/<!--auto:doc\.status-->([\s\S]*?)<!--\/auto-->/.exec(text)?.[1] || '').trim();
    const remaining = fields.unfilled(text).length;
    left += remaining;
    const stat = await fs.stat(path.join(folder, f));
    docs.push({ ref, file: f, title: docTitle, status, left: remaining, changed: stat.mtime.toISOString().slice(0, 10), doc: { id: ref, items: parsed.items } });
  }
  const who = AUDIENCES[audience];
  const label = who[lang] || who.en;
  const orgName = org || colors.name || '';
  const heading = title || (docs.length === 1 ? docs[0].title : repo);
  const date = new Date().toISOString().slice(0, 10);
  const internal = render.AUDIENCE_LEVEL[audience] >= render.AUDIENCE_LEVEL.internal;
  // Markdown: GitHub reads it; same order, without the page layout.
  const md = ['# ' + heading, '', '> ' + [orgName, repo, ver, label, date].filter(Boolean).join(' · '), '', '> ' + who.note[lang], '', '## ' + L('Table des matières', 'Contents'), '',
    ...docs.map(d => '- [' + d.ref + ' · ' + d.title + '](#' + render.slug(d.title) + ')' + (internal && d.left ? ' (' + d.left + L(' zone(s) à remplir', ' zone(s) to fill') + ')' : '')), '',
    ...docs.flatMap(d => ['---', '', render.renderDocMarkdown(d.doc, { audience, shift: 0 }), ''])].join('\n');
  await fs.writeFile(path.join(dir, name + '.md'), core.redact(md, audience));
  // HTML: the same, laid out for screen and paper.
  const slugs = new Set();
  let figures = 0;
  const parts = docs.map(d => {
    const headings = [];
    const html = render.renderDocHtml(d.doc, { audience, slugs, headings, logoHtml: logos.header ? '<img src="' + esc(logos.header) + '" alt="">' : '', figure: b => { figures++; return { kind: 'code', code: render.mermaidOf(b.body)[0] || b.body }; } });
    return { d, html, headings: headings.filter(x => x.level <= 2) };
  });
  const toc = '<nav class="toc"><h2>' + L('Table des matières', 'Contents') + '</h2><ol>' + parts.map(({ d, headings }) => '<li><a href="#' + esc(d.ref) + '"><span class="ref">' + esc(d.ref) + '</span><span>' + esc(d.title) + '</span>' + (internal && d.left ? '<span class="left">' + d.left + L(' à remplir', ' to fill') + '</span>' : '') + '</a>'
    + (headings.length > 1 ? '<ol>' + headings.slice(1, 13).map(x => '<li><a href="#' + esc(x.id) + '">' + esc(x.text) + '</a></li>').join('') + '</ol>' : '') + '</li>').join('') + '</ol></nav>';
  const cover = '<section class="cover"><div>' + (logos.cover ? '<div class="logo"><img src="' + esc(logos.cover) + '" alt="' + esc(orgName) + '"></div>' : '') + '</div>'
    + '<div><p class="sub">' + esc([orgName, repo].filter(Boolean).join(' · ')) + '</p><h1>' + esc(heading) + '</h1>' + (docs.length > 1 ? '<p class="sub">' + docs.length + L(' documents', ' documents') + '</p>' : '') + '</div>'
    + '<div><dl><dt>' + L('Version', 'Version') + '</dt><dd>' + esc(ver) + '</dd><dt>' + L('Date', 'Date') + '</dt><dd>' + esc(date) + '</dd>' + (docs.length === 1 && docs[0].status ? '<dt>' + L('Statut', 'Status') + '</dt><dd>' + esc(docs[0].status) + '</dd>' : '') + '<dt>' + L('Diffusion', 'Audience') + '</dt><dd><span class="class">' + esc(label) + '</span></dd></dl><p class="note">' + esc(who.note[lang]) + '</p><div class="bar"></div></div></section>';
  const control = internal ? '<section class="control"><h2>' + L('Suivi des documents', 'Document control') + '</h2><table><thead><tr><th>' + L('Référence', 'Reference') + '</th><th>' + L('Titre', 'Title') + '</th><th>' + L('Statut', 'Status') + '</th><th>' + L('Zones à remplir', 'Zones to fill') + '</th><th>' + L('Modifié', 'Changed') + '</th>' + (audience === 'audit' ? '<th>' + L('Source', 'Source') + '</th>' : '') + '</tr></thead><tbody>'
    + docs.map(d => '<tr><td>' + esc(d.ref) + '</td><td>' + esc(d.title) + '</td><td>' + esc(d.status) + '</td><td class="n">' + d.left + '</td><td>' + d.changed + '</td>' + (audience === 'audit' ? '<td><code>documentation/' + esc(ver + '/' + d.file) + '</code></td>' : '') + '</tr>').join('') + '</tbody></table></section>' : '';
  const runHead = [orgName, heading].filter(Boolean).join(' · ');
  const runFoot = [label, repo, ver].filter(Boolean).join(' · ');
  let body = parts.map(p => p.html).join('\n');
  const images = await copyImages(body, folder, repoDir, dir);
  body = images.html;
  const useMermaid = figures > 0 || /<pre class="mermaid">|<code class="language-mermaid">/.test(body);
  body = body.replace(/<pre><code class="language-mermaid">([\s\S]*?)<\/code><\/pre>/g, '<pre class="mermaid">$1</pre>');
  if (useMermaid && await exists(MERMAID)) { await fs.mkdir(path.join(dir, 'assets'), { recursive: true }); await fs.copyFile(MERMAID, path.join(dir, 'assets', 'mermaid.min.js')); }
  const script = useMermaid ? '<script src="assets/mermaid.min.js"></script><script>if(window.mermaid){mermaid.initialize({startOnLoad:false,securityLevel:"strict",theme:"base",themeVariables:{primaryColor:"' + colors.primary + '22",primaryBorderColor:"' + colors.primary + '",lineColor:"' + colors.primary + '",clusterBkg:"' + colors.primary + '08",clusterBorder:"' + colors.primary + '44",titleColor:"' + colors.primary + '",edgeLabelBackground:"#ffffff",fontFamily:getComputedStyle(document.body).fontFamily,fontSize:"16px"}});' + FONTS_READY + '.then(function(){return mermaid.run()}).finally(function(){document.body.dataset.ready="1"})}else{document.body.dataset.ready="1"}</script>' : '';
  const html = '<!doctype html><html lang="' + (lang === 'fr' ? 'fr' : 'en') + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(heading) + '</title>' + (logos.favicon ? '<link rel="icon" href="' + esc(logos.favicon) + '">' : '') + '<link rel="stylesheet" href="' + name + '.css"></head><body>'
    + '<header class="site">' + (logos.header ? '<img src="' + esc(logos.header) + '" alt="">' : '') + '<strong>' + esc(heading) + '</strong><span>' + esc(ver) + '</span><span class="class">' + esc(label) + '</span></header>'
    + '<main>' + cover + toc + body + control + '</main>' + script + '</body></html>';
  await fs.writeFile(path.join(dir, name + '.css'), css(colors, { header: runHead, footer: runFoot, label }));
  await fs.writeFile(path.join(dir, name + '.html'), html);
  const written = [name + '.md', name + '.html', name + '.css', ...Object.values(logos), ...images.files, ...colors.fontFiles.map(f => 'assets/fonts/' + f.name)];
  let pdfError = '';
  if (pdf) { try { await printPdf(path.join(dir, name + '.html'), path.join(dir, name + '.pdf'), useMermaid); written.push(name + '.pdf'); } catch (e) { pdfError = e.message; } }
  if (name === 'README') {
    await fs.writeFile(path.join(dir, 'index.json'), JSON.stringify({ repo, version: ver, audience, generatedAt: new Date().toISOString(), pack: pack ? path.basename(pack) : null, documents: docs.map(d => ({ ref: d.ref, title: d.title, file: 'documentation/' + ver + '/' + d.file, left: d.left })) }, null, 2) + '\n');
    written.push('index.json');
    await writeIndex(outRoot);
  }
  return { dir, files: written, documents: docs.length, left, version: ver, pdfError, main: path.join(dir, name + (pdf && !pdfError ? '.pdf' : '.html')) };
}

/** .corral/out/docs/INDEX.md: one line per repository with consolidated documentation. */
async function writeIndex(outRoot) {
  const base = path.join(outRoot, 'docs');
  const rows = [];
  for (const repo of (await fs.readdir(base).catch(() => [])).sort()) {
    const info = await fs.readFile(path.join(base, repo, 'index.json'), 'utf8').then(JSON.parse).catch(() => null);
    if (info) rows.push('| ' + repo + ' | ' + info.version + ' | ' + info.audience + ' | ' + info.documents.length + ' | [md](' + repo + '/README.md) · [html](' + repo + '/README.html) | ' + info.generatedAt.slice(0, 10) + ' |');
  }
  await fs.mkdir(base, { recursive: true });
  await fs.writeFile(path.join(base, 'INDEX.md'), '# Consolidated documentation\n\n| Repository | Version | Audience | Documents | Files | Date |\n|---|---|---|---|---|---|\n' + rows.join('\n') + '\n');
}

/** What the output folder holds: [{ kind, about, entries: [{ name, path, size, mtime, dir }] }]. */
async function listOutputs(outRoot) {
  const out = [];
  for (const [kind, about] of Object.entries(KINDS)) {
    const dir = path.join(outRoot, kind);
    const entries = [];
    for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = path.join(dir, e.name);
      const st = await fs.stat(p).catch(() => null);
      if (st) entries.push({ name: e.name, path: p, size: st.size, mtime: st.mtime.toISOString(), dir: e.isDirectory() });
    }
    entries.sort((a, b) => b.mtime.localeCompare(a.mtime));
    out.push({ kind, about, dir, entries });
  }
  return out;
}

/** A conformity report of the fleet in reports/. */
async function writeReport(outRoot, name, markdown) {
  const dir = path.join(outRoot, 'reports');
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, name);
  await fs.writeFile(file, markdown);
  return file;
}

module.exports = { consolidate, writeIndex, listOutputs, writeReport, brand, printPdf, AUDIENCES, KINDS };
