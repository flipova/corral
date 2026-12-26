'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { buildSitePlan } = require('../core/docs-site.cjs');

const doc = body => `<!-- corral:section:start id="s01" type="intro" title="T" order="1" after="" -->\n# Guide\n\n${body}\n<!-- corral:section:end id="s01" -->\n`;

test('a French site keeps updating its own generated pages', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-site-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'documentation'));
  const write = async body => fs.writeFile(path.join(root, 'documentation/CRL-001_guide.md'), doc(body));
  const opts = { sources: ['documentation/CRL-001_guide.md'], engineId: 'docusaurus', repository: { repo: 'corral', org: 'o', url: 'https://example.com/o/corral' }, siteUrl: 'https://o.example.com/corral/', language: 'fr' };
  const apply = async plan => { for (const c of plan.changes) { const d = path.join(root, c.path); await fs.mkdir(path.dirname(d), { recursive: true }); await fs.writeFile(d, c.content); } };
  await write('Première version.');
  await apply(await buildSitePlan(root, opts));
  await write('Deuxième version.');
  const plan = await buildSitePlan(root, opts);
  assert.ok(plan.changes.some(c => c.path === 'website/docs/CRL-001.md' && c.content.includes('Deuxième')));
  assert.deepEqual(plan.preserved, []);
});

test('a page written in the other language is used as it is, without its badge', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-site-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'documentation', 'i18n'), { recursive: true }); await fs.mkdir(path.join(root, 'docs'));
  await fs.writeFile(path.join(root, 'documentation/CRL-001_guide.md'), doc('Texte français.'));
  await fs.writeFile(path.join(root, 'documentation/i18n/en.json'), JSON.stringify({ version: 1, source: 'fr', target: 'en', entries: {} }));
  await fs.writeFile(path.join(root, 'docs/guide.md'), '[![Translate](https://x)](https://y)\n\n# The guide\n\nEnglish text.\n');
  const plan = await buildSitePlan(root, { sources: ['documentation/CRL-001_guide.md'], engineId: 'docusaurus', repository: { repo: 'corral', org: 'o', url: 'https://example.com/o/corral' }, siteUrl: 'https://o.example.com/corral/', language: 'fr', translations: ['en'], translated: { en: { 'CRL-001': 'docs/guide.md' } } });
  const page = plan.changes.find(c => /i18n\/en.*CRL-001\.md$/.test(c.path)).content;
  assert.match(page, /title: "The guide"/); assert.match(page, /English text/); assert.doesNotMatch(page, /Translate|français/);
  assert.deepEqual(plan.untranslated, []);
});
