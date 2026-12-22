'use strict';
/**
 * How Corral looks: the theme (follow VS Code, light or dark) and the style of the organization, taken from its
 * assets pack. The pack gives the colors (design/themes.xml and tokens.xml, light and dark), the name and the mark
 * (visuals/logos); `corral/theme.json` in the pack refines it for Corral alone:
 *   { "name": "Acme", "theme": { "light": "light", "dark": "dark" }, "accent": { "light": "token:primary.600", "dark": "#7FB2BB" },
 *     "font": "token:body" | "file:Marianne" | "Inter, sans-serif", "radius": 6, "density": "comfortable" | "compact",
 *     "logo": "visuals/logos/mark.svg" }
 * The Style screen writes it with references to what the pack already has (its themes, color tokens, fonts and
 * logos): nothing is copied. Every value is checked: a color is a token of the pack or a hex color, a font a token,
 * a font file of the pack or a plain family list, a logo a small image inside the pack.
 */
const fs = require('node:fs/promises');
const path = require('node:path');

const THEMES = ['auto', 'light', 'dark'];
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const FONT = /^[\w\s,"'.-]{1,160}$/;
const IMAGE = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

const readText = file => fs.readFile(file, 'utf8').catch(() => '');
const readJson = async file => { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return null; } };

/** Relative luminance, to pick the text that reads on the accent. */
function luminance(hex) {
  const h = hex.length === 4 ? hex.slice(1).split('').map(c => c + c).join('') : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** White or near-black, whichever contrasts more with the color (WCAG ratio). */
const onColor = hex => { const l = luminance(hex); return 1.05 / (l + 0.05) >= (l + 0.05) / (luminance('#111418') + 0.05) ? '#ffffff' : '#111418'; };

/** The primary color of a theme of the pack ("light" or "dark"), through its token. */
function primaryOf(themes, tokens, id) {
  const theme = new RegExp('<theme id="' + id + '"[\\s\\S]*?</theme>').exec(themes)?.[0] || '';
  const ref = /\$ref\.tokens\.color\.([\w.]+)/.exec(/<role id="primary">[\s\S]*?<\/role>/.exec(theme)?.[0] || '')?.[1];
  const value = ref && new RegExp('<value id="' + ref.replace(/\./g, '\\.') + '">(#[0-9a-fA-F]{3,8})</value>').exec(tokens)?.[1];
  return value && HEX.test(value) ? value : '';
}

/** Every theme of the pack: [{ id, mode, variant, primary }]. */
function themesOf(themes, tokens) {
  return [...String(themes).matchAll(/<theme id="([^"]+)"([^>]*)>/g)].map(m => ({ id: m[1], mode: /mode="([^"]+)"/.exec(m[2])?.[1] || '', variant: /variant="([^"]+)"/.exec(m[2])?.[1] || '', primary: primaryOf(themes, tokens, m[1]) }));
}
/** The color tokens of the pack: [{ id, value }]. */
const colorsOf = tokens => [...String(tokens).matchAll(/<value id="([\w.-]+)">(#[0-9a-fA-F]{3,8})<\/value>/g)].map(m => ({ id: m[1], value: m[2] }));
/** The font families of the pack: tokens (with a usable family list) and font files of its fonts folder. */
async function fontsOf(pack, tokens, meta) {
  const out = [];
  for (const m of String(tokens).matchAll(/<value id="([\w.-]+)">\s*(?:<native>[^<]*<\/native>\s*)?<web>([^<]+)<\/web>/g)) if (!/var\(|[;{}<>]/.test(m[2])) out.push({ ref: 'token:' + m[1], label: m[1] + ' · ' + m[2].trim(), family: m[2].trim() });
  const dir = path.resolve(pack, 'docs', typeof meta?.folders?.fonts === 'string' ? meta.folders.fonts : '../fonts');
  if (!path.relative(pack, dir).startsWith('..')) {
    const families = new Map();
    for (const f of (await fs.readdir(dir).catch(() => [])).filter(f => /\.(woff2?|ttf|otf)$/i.test(f))) {
      const family = f.replace(/\.[^.]+$/, '').replace(/[-_ ]?(thin|extralight|light|regular|book|medium|semibold|bold|extrabold|black)?[-_ ]?(italic)?$/i, '') || f;
      if (!families.has(family) || /regular|book/i.test(f)) families.set(family, path.join(dir, f));
    }
    for (const [family, file] of families) out.push({ ref: 'file:' + family, label: family + ' (' + path.basename(file) + ')', family: '"' + family + '", system-ui, sans-serif', file });
  }
  return out;
}
/** Logos and images of the pack: metadata images, then the files of visuals/logos. [{ path, label }] */
async function logosOf(pack, meta) {
  const out = new Map();
  for (const [k, rel] of Object.entries(meta?.images || {})) if (typeof rel === 'string') { const p = path.join('docs', rel).split(path.sep).join('/'); const norm = path.relative(pack, path.resolve(pack, p)).split(path.sep).join('/'); out.set(norm, { path: norm, label: k + ' · ' + path.basename(rel) }); }
  for (const f of await fs.readdir(path.join(pack, 'visuals', 'logos')).catch(() => [])) if (IMAGE[path.extname(f).toLowerCase()]) { const p = 'visuals/logos/' + f; if (!out.has(p)) out.set(p, { path: p, label: f }); }
  return [...out.values()];
}

/** What the Style screen offers, all taken from the pack, and what corral/theme.json says now. */
async function catalog(pack) {
  if (!pack) return null;
  const [themes, tokens, meta, current] = await Promise.all([
    readText(path.join(pack, 'design', 'themes.xml')), readText(path.join(pack, 'design', 'tokens.xml')),
    readJson(path.join(pack, 'docs', 'metadata.json')), readJson(path.join(pack, 'corral', 'theme.json')),
  ]);
  const logos = await logosOf(pack, meta);
  for (const l of logos) l.data = await logoOf(pack, l.path);
  return { dir: pack, file: path.join(pack, 'corral', 'theme.json'), pack: path.basename(pack), brand: typeof meta?.brand === 'string' ? meta.brand : '', themes: themesOf(themes, tokens), colors: colorsOf(tokens), fonts: (await fontsOf(pack, tokens, meta)).map(({ file, ...f }) => f), logos, current: current && typeof current === 'object' ? current : {} };
}

/** A color: "token:<id>" of the pack, or a hex color. */
const colorRef = (value, tokens) => {
  if (typeof value !== 'string') return '';
  if (value.startsWith('token:')) { const v = new RegExp('<value id="' + value.slice(6).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '">(#[0-9a-fA-F]{3,8})</value>').exec(tokens)?.[1]; return v && HEX.test(v) ? v : ''; }
  return HEX.test(value) ? value : '';
};

async function logoOf(pack, rel) {
  if (typeof rel !== 'string' || !rel) return '';
  const file = path.resolve(pack, rel);
  if (path.relative(pack, file).startsWith('..') || !IMAGE[path.extname(file).toLowerCase()]) return '';
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 256 * 1024) return '';
    return 'data:' + IMAGE[path.extname(file).toLowerCase()] + ';base64,' + (await fs.readFile(file)).toString('base64');
  } catch { return ''; }
}

/**
 * `theme`: auto | light | dark; `style`: organization | corral; `pack`: folder of the assets pack or null.
 * Returns { theme, style, brand: null | { name, light, dark, onLight, onDark, radius, font, density, logo, source } }.
 */
async function appearance({ theme = 'auto', style = 'organization', pack = null } = {}) {
  const out = { theme: THEMES.includes(theme) ? theme : 'auto', style: style === 'corral' ? 'corral' : 'organization', brand: null };
  if (out.style !== 'organization' || !pack) return out;
  const [themes, tokens, meta, custom] = await Promise.all([
    readText(path.join(pack, 'design', 'themes.xml')), readText(path.join(pack, 'design', 'tokens.xml')),
    readJson(path.join(pack, 'docs', 'metadata.json')), readJson(path.join(pack, 'corral', 'theme.json')),
  ]);
  const c = custom && typeof custom === 'object' ? custom : {};
  const accent = typeof c.accent === 'string' ? { light: c.accent, dark: c.accent } : (c.accent && typeof c.accent === 'object' ? c.accent : {});
  const themeIds = c.theme && typeof c.theme === 'object' ? c.theme : {};
  const light = colorRef(accent.light, tokens) || primaryOf(themes, tokens, typeof themeIds.light === 'string' ? themeIds.light : 'light') || primaryOf(themes, tokens, 'light');
  const dark = colorRef(accent.dark, tokens) || primaryOf(themes, tokens, typeof themeIds.dark === 'string' ? themeIds.dark : 'dark') || primaryOf(themes, tokens, 'dark') || light;
  // a font of the pack: a token (its family list) or a font file (sent as data, at most 600 KB)
  let font = '', fontFace = null;
  if (typeof c.font === 'string' && c.font.startsWith('token:') || typeof c.font === 'string' && c.font.startsWith('file:')) {
    const f = (await fontsOf(pack, tokens, meta)).find(x => x.ref === c.font);
    if (f) { font = f.family; if (f.file) { const st = await fs.stat(f.file).catch(() => null); if (st && st.size <= 600 * 1024) fontFace = { family: c.font.slice(5), data: 'data:font/' + path.extname(f.file).slice(1).toLowerCase() + ';base64,' + (await fs.readFile(f.file)).toString('base64') }; } }
  } else if (typeof c.font === 'string' && FONT.test(c.font)) font = c.font;
  const name = typeof c.name === 'string' && c.name.length <= 60 ? c.name : typeof meta?.brand === 'string' ? meta.brand : '';
  const images = meta?.images || {};
  const logoRel = typeof c.logo === 'string' ? c.logo : (typeof images.mark === 'string' ? path.join('docs', images.mark) : typeof images.favicon === 'string' ? path.join('docs', images.favicon) : '');
  const logo = await logoOf(pack, logoRel);
  if (!light && !name && !logo) return out;
  out.brand = {
    name, logo, source: path.basename(pack),
    light: light || '', dark: dark || '', onLight: light ? onColor(light) : '', onDark: dark ? onColor(dark) : '',
    radius: Number.isFinite(c.radius) && c.radius >= 0 && c.radius <= 16 ? c.radius : null,
    font, fontFace,
    density: c.density === 'compact' ? 'compact' : 'comfortable',
  };
  return out;
}

module.exports = { appearance, catalog, THEMES, onColor, primaryOf };
