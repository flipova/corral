'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const D = require('../core/documents.cjs');
const C = require('../core/consolidate.cjs');

test('consolidated documentation goes to .corral/out/docs/<repo>, dressed with the pack, sources untouched', async () => {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-out-'));
  const pack = path.join(ws, 'flipova.assets');
  await D.scaffoldPack(pack, { org: 'flipova' });
  const repo = path.join(ws, 'flipova.api');
  await fs.mkdir(repo);
  const facts = { org: 'flipova', repo: 'flipova.api', owner: 'Ana', 'product.name': 'Flipova API' };
  await D.createDocument({ repoDir: repo, pack, key: '22', ref: 'FLP-001', facts });
  await D.createDocument({ repoDir: repo, pack, key: '28', ref: 'FLP-002', facts });
  const source = await fs.readFile(path.join(repo, 'documentation/v0.1/FLP-001_Compte_Rendu_de_Reunion_v0.1.md'), 'utf8');
  await fs.appendFile(path.join(repo, 'documentation/v0.1/FLP-001_Compte_Rendu_de_Reunion_v0.1.md'), '\nContact: ana@flipova.fr token ghp_abcdefghijklmnopqrstuvwxyz0123456789\n'); // pragma: allowlist secret (test data)
  const out = path.join(ws, 'starter', '.corral', 'out');
  const r = await C.consolidate({ repoDir: repo, repo: 'flipova.api', outRoot: out, pack, audience: 'public' });
  assert.equal(r.dir, path.join(out, 'docs', 'flipova.api'));
  assert.equal(r.documents, 2); assert.ok(r.left > 0);
  assert.ok(r.files.includes('assets/cover.svg'));
  const md = await fs.readFile(path.join(r.dir, 'README.md'), 'utf8');
  assert.match(md, /FLP-001 · Flipova API, Compte rendu/);
  assert.doesNotMatch(md, /corral:section|ghp_abcdefghij|ana@flipova\.com/, 'markers gone, secrets and e-mails masked');
  const html = await fs.readFile(path.join(r.dir, 'README.html'), 'utf8');
  assert.match(html, /class="cover"/); assert.match(html, /class="toc"/);
  assert.doesNotMatch(html, /class="control"/, 'no document control table for the public');
  assert.match(await fs.readFile(path.join(r.dir, 'README.css'), 'utf8'), /@bottom-right\{content:counter\(page\)/);
  const audit = await C.consolidate({ repoDir: repo, repo: 'flipova.api', outRoot: out, pack, audience: 'audit', files: ['FLP-002_Guide_de_Demarrage_v0.1.md'], name: 'FLP-002-audit', org: 'Flipova' });
  assert.equal(audit.documents, 1);
  const one = await fs.readFile(path.join(audit.dir, 'FLP-002-audit.html'), 'utf8');
  assert.match(one, /class="control"/); assert.match(one, /Confidentiel · audit/); assert.match(one, /Flipova/);
  assert.ok(await fs.stat(path.join(r.dir, 'README.html')), 'a single export keeps the consolidated one');
  assert.match(html, /<img src="assets\/cover\.svg"/);
  assert.match(await fs.readFile(path.join(r.dir, 'README.css'), 'utf8'), /--primary:#245B65/i);
  assert.match(await fs.readFile(path.join(out, 'docs', 'INDEX.md'), 'utf8'), /\| flipova\.api \| v0\.1 \| public \| 2 \|/);
  assert.equal((await fs.readFile(path.join(repo, 'documentation/v0.1/FLP-001_Compte_Rendu_de_Reunion_v0.1.md'), 'utf8')).startsWith(source), true);
  const outputs = await C.listOutputs(out);
  assert.equal(outputs.find(o => o.kind === 'docs').entries.length, 2);
  assert.equal((await C.brand(null)).primary, '#2F727E');
  await fs.rm(ws, { recursive: true, force: true });
});

test('a diagram is drawn in the font it was measured in, and nothing is wider than the sheet', async () => {
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-fig-')), repo = path.join(ws, 'api'), folder = path.join(repo, 'documentation', 'v0.1');
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, 'API-001_Index_v0.1.md'), '<!-- corral:section:start id="sec-1" type="section" title="Index" level="1" order="1" after="" -->\n# Index\n\n```mermaid\nflowchart LR\n  A["Architecture"] --> B["Modèle de données"]\n```\n<!-- corral:section:end id="sec-1" -->\n');
  const r = await C.consolidate({ repoDir: repo, repo: 'api', outRoot: path.join(ws, 'out') });
  const html = await fs.readFile(path.join(r.dir, 'README.html'), 'utf8'), css = await fs.readFile(path.join(r.dir, 'README.css'), 'utf8');
  // the font is named, never inherited from a <pre>, and is there before anything is measured
  assert.doesNotMatch(html, /fontFamily:"inherit"/); assert.match(html, /document\.fonts\.load[\s\S]*mermaid\.run\(\)/);
  assert.match(css, /pre\.mermaid\{[^}]*font:16px\/1\.5 var\(--font\)/); assert.match(css, /pre,code\{overflow-wrap:anywhere\}/);
  await fs.rm(ws, { recursive: true, force: true });
});
