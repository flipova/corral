const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { buildSitePlan } = require('../core/docs-site.cjs');

const name = 'ARC-001_intro.md';
const publicSection = [
  '<!-- corral:section:start id="public" -->',
  '# Architecture',
  'Public information',
  '<!-- corral:section:end id="public" -->',
  '<!-- corral:section:start id="internal" audience="internal" -->',
  'Internal content should never be published.',
  '<!-- corral:section:end id="internal" -->',
].join('\n');
const options = {
  sources: [name],
  repository: { repo: 'sample', org: 'acme', url: 'https://github.com/acme/sample' },
  siteUrl: 'https://acme.github.io/sample/',
};

test('plans public sites across supported engines and preserves existing owned files', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-site-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, name), publicSection);
  await fs.mkdir(path.join(root, 'website'));
  await fs.writeFile(path.join(root, 'website', 'mkdocs.yml'), 'site_name: Custom');
  for (const engineId of ['docusaurus', 'mkdocs', 'vitepress', 'mdbook', 'sphinx']) {
    const plan = await buildSitePlan(root, { ...options, engineId });
    const output = plan.changes.map(file => file.content).join('\n');
    assert.match(output, /Public information/);
    assert.doesNotMatch(output, /Internal content should never be published/);
    if (engineId === 'mkdocs') assert.ok(plan.preserved.includes('website/mkdocs.yml'));
  }
  await fs.writeFile(path.join(root, name), publicSection.replace('Public information', '[?Write this]'));
  await assert.rejects(buildSitePlan(root, { ...options, engineId: 'mkdocs' }), /Resolve the open fields/);
});

test('uses legacy branding templates and local translation caches without network access', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-site-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, name), publicSection);
  await fs.mkdir(path.join(root, 'documentation', 'i18n'), { recursive: true });
  const { hashOf } = await import('../services/docs-translation.mjs');
  await fs.writeFile(path.join(root, 'documentation', 'i18n', 'en.json'), JSON.stringify({
    version: 1, source: 'fr', target: 'en', entries: {
      [hashOf('Public information')]: { src: 'Public information', tgt: 'Translated text' },
    },
  }));
  const pack = path.join(root, 'branding');
  await fs.mkdir(path.join(pack, 'docs', 'mkdocs'), { recursive: true });
  await fs.writeFile(path.join(pack, 'docs', 'mkdocs', 'mkdocs.yml.tpl'), 'site_name: Test brand\n');
  const plan = await buildSitePlan(root, { ...options, engineId: 'mkdocs', translations: ['en'], brandingRoot: pack });
  assert.equal(plan.changes.find(file => file.path === 'website/mkdocs.yml').content, 'site_name: Test brand\n');
  assert.ok(plan.changes.some(file => file.content.includes('Translated text')));
});
