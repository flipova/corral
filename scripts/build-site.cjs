'use strict';
// The documentation site of the public repository (website/, Docusaurus), written again from documentation/<latest>:
// the same generator as `corral docs docusaurus`. Run by the docs step of the pipeline before `npm run build`, and by
// hand: node scripts/build-site.cjs. The project files that are yours (docusaurus.config.ts…) are kept.
const fs = require('node:fs');
const path = require('node:path');
const { buildSitePlan } = require('../core/docs-site.cjs');

// The English pages are the guides of the extension (docs/), written in English: one text for both. The other documents
// go through documentation/i18n/en.json.
const ENGLISH = Object.fromEntries(Object.entries({ '002': 'demarrage', '003': 'concepts', '004': 'flotte', '005': 'depot', '006': 'conformite', '007': 'documents', '008': 'environnement', '009': 'coffre', '010': 'forges', '011': 'securite', '012': 'scripts', '013': 'terminal', '014': 'migration', '015': 'faq', '016': 'notes-de-version', '017': 'plugins', '018': 'assistant', '019': 'reglages', '020': 'telephone' }).map(([n, f]) => ['CRL-' + n, 'docs/' + f + '.md']));

(async () => {
  const root = path.resolve(__dirname, '..');
  const docs = path.join(root, 'documentation');
  const versions = fs.readdirSync(docs).filter(v => /^v\d+\.\d+$/.test(v)).sort((a, b) => a.slice(1).split('.').map(Number).reduce((x, n, i) => x || n - b.slice(1).split('.').map(Number)[i], 0));
  const latest = versions[versions.length - 1];
  if (!latest) throw new Error('No documentation/vX.Y folder.');
  const sources = fs.readdirSync(path.join(docs, latest)).filter(f => f.endsWith('.md')).map(f => 'documentation/' + latest + '/' + f);
  const plan = await buildSitePlan(root, {
    sources, engineId: 'docusaurus', language: 'fr', translations: ['en'], translated: { en: ENGLISH }, brandingRoot: null,
    repository: { repo: 'corral', name: 'Corral', description: require('../package.nls.fr.json').description, descriptions: { en: require('../package.nls.json').description }, org: 'flipova', url: 'https://github.com/flipova/corral' },
    siteUrl: 'https://flipova.github.io/corral/',
  });
  const changes = Array.isArray(plan) ? plan : plan.changes;
  for (const u of plan.untranslated || []) console.log('::warning::' + u.name + ' (' + u.detail + ')');
  let n = 0;
  for (const c of changes) {
    if (c.content == null) continue;
    const file = path.join(root, c.path);
    if (c.keep && fs.existsSync(file)) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, c.content); n++;
  }
  console.log('website: ' + n + ' files from documentation/' + latest + ' (' + sources.length + ' documents)');
})().catch(e => { console.error(e.message); process.exit(1); });
