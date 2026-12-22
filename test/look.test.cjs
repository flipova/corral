'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const D = require('../core/documents.cjs');
const { appearance, onColor } = require('../core/appearance.cjs');
const envseed = require('../core/envseed.cjs');
const envfile = require('../core/envfile.cjs');

test('Corral wears the style of the organization from its pack, refined by corral/theme.json', async t => {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-look-'));
  t.after(() => fs.rm(ws, { recursive: true, force: true }));
  const pack = path.join(ws, 'acme.local.assets');
  await D.scaffoldPack(pack, { org: 'Acme', local: true });
  const a = await appearance({ theme: 'dark', pack });
  assert.equal(a.theme, 'dark');
  assert.equal(a.brand.name, 'Acme');
  assert.equal(a.brand.light, '#245B65');
  assert.match(a.brand.logo, /^data:image\/svg\+xml;base64,/);
  await fs.mkdir(path.join(pack, 'corral'));
  await fs.writeFile(path.join(pack, 'corral', 'theme.json'), JSON.stringify({ name: 'ACME', accent: { light: '#7a1f5c', dark: 'red;}' }, radius: 2, font: 'Inter, sans-serif', logo: '../../etc/passwd', density: 'compact' }));
  const b = await appearance({ pack, theme: 'nope' });
  assert.equal(b.theme, 'auto');
  assert.equal(b.brand.name, 'ACME');
  assert.equal(b.brand.light, '#7a1f5c');
  assert.notEqual(b.brand.dark, 'red;}', 'only hex colors');
  assert.equal(b.brand.logo, '', 'no file outside the pack');
  assert.equal(b.brand.radius, 2); assert.equal(b.brand.density, 'compact');
  assert.equal((await appearance({ pack, style: 'corral' })).brand, null);
  assert.equal(onColor('#ffffff'), '#111418'); assert.equal(onColor('#000091'), '#ffffff');
});

test('corral.env starts with what can be detected, never a guess, never over a value', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-seed-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'legal'));
  await fs.writeFile(path.join(dir, 'legal', 'profile.json'), JSON.stringify({ legalName: 'Acme SAS' }));
  const entries = await envseed.detect({ starter: dir, origin: 'git@gitlab.com:acme/platform/starter.git', login: 'ana' });
  const env = envfile.parse(envseed.render(entries));
  assert.deepEqual(env, { CORRAL_ORG: 'acme/platform', CORRAL_HOST: 'gitlab.com', CORRAL_FORGE: 'gitlab', CORRAL_GIT_PROTOCOL: 'ssh', CORRAL_STARTER_REPO: 'starter', CORRAL_OWNER: '@ana', CORRAL_LICENSE_HOLDER: 'Acme SAS' });
  assert.deepEqual(envseed.missing('CORRAL_ORG=other\n', entries).map(e => e.key).includes('CORRAL_ORG'), false);
  const self = await envseed.detect({ starter: dir, origin: 'https://git.example.com/acme/starter' });
  assert.equal(self.find(e => e.key === 'CORRAL_FORGE'), undefined, 'an unknown host is not guessed');
  assert.deepEqual(await envseed.detect({ starter: path.join(dir, 'none') }), []);
});

test('the style refers to what the pack has: themes, color tokens, fonts and logos', async t => {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-style-'));
  t.after(() => fs.rm(ws, { recursive: true, force: true }));
  const pack = path.join(ws, 'acme.local.assets');
  await D.scaffoldPack(pack, { org: 'Acme', local: true });
  const { catalog } = require('../core/appearance.cjs');
  const c = await catalog(pack);
  assert.deepEqual(c.themes.map(x => x.id), ['light', 'dark']);
  assert.ok(c.colors.some(x => x.id === 'primary.700')); assert.ok(c.fonts.some(f => f.ref === 'token:sans')); assert.ok(c.logos.some(l => l.path === 'visuals/logos/mark.svg' && l.data));
  await fs.mkdir(path.join(pack, 'fonts')); await fs.writeFile(path.join(pack, 'fonts', 'Brand-Regular.woff2'), Buffer.from('wOF2'));
  await fs.mkdir(path.join(pack, 'corral')); await fs.writeFile(path.join(pack, 'corral', 'theme.json'), JSON.stringify({ theme: { light: 'light', dark: 'dark' }, accent: { light: 'token:primary.700' }, font: 'file:Brand', logo: 'visuals/logos/logo-header.svg' }));
  const a = await appearance({ pack });
  assert.equal(a.brand.light, c.colors.find(x => x.id === 'primary.700').value);
  assert.equal(a.brand.dark, '#7FB2BB', 'the dark accent comes from the dark theme of the pack');
  assert.match(a.brand.font, /^"Brand"/); assert.equal(a.brand.fontFace.family, 'Brand'); assert.match(a.brand.fontFace.data, /^data:font\/woff2;base64,/);
  assert.match(a.brand.logo, /^data:image\/svg\+xml/);
});
