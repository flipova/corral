'use strict';
// The guides say what the extension has: every command, every setting, and links that lead somewhere.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const latest = fs.readdirSync(path.join(root, 'documentation')).filter(v => /^v\d+\.\d+$/.test(v)).sort((a, b) => parseFloat(a.slice(1)) - parseFloat(b.slice(1))).pop();

test('the command reference is the list of commands (node scripts/terminal-doc.cjs writes it)', () => {
  const { files, rewrite } = require('../scripts/terminal-doc.cjs');
  for (const [file, lang] of files()) { const text = fs.readFileSync(file, 'utf8'); assert.equal(text, rewrite(text, lang), path.relative(root, file) + ' is behind core/cli.cjs'); }
});

test('the settings checklist names every setting of the extension, in both languages', () => {
  const conf = [].concat(JSON.parse(read('package.json')).contributes.configuration);
  const names = conf.flatMap(c => Object.keys(c.properties));
  for (const f of ['docs/reglages.md', 'documentation/' + latest + '/CRL-019_reglages.md']) { const text = read(f); assert.deepEqual(names.filter(n => !text.includes('`' + n + '`')), [], f); }
});

test('the guides named in the README and in the guides exist, and every guide is in the README', () => {
  const guides = fs.readdirSync(path.join(root, 'docs')).filter(f => f.endsWith('.md'));
  for (const f of ['README.md', ...guides.map(g => 'docs/' + g)]) for (const m of read(f).matchAll(/`docs\/([a-z][\w-]*\.md)`/g)) assert.ok(guides.includes(m[1]), f + ' names docs/' + m[1]);
  assert.deepEqual(guides.filter(g => !read('README.md').includes('docs/' + g)), []);
});

test('the sections of the French documents follow each other', () => {
  for (const f of fs.readdirSync(path.join(root, 'documentation', latest))) {
    const text = read('documentation/' + latest + '/' + f);
    const starts = [...text.matchAll(/section:start id="s(\d+)"[^>]*order="(\d+)" after="(?:s(\d+))?"/g)].map(m => [+m[1], +m[2], m[3] ? +m[3] : 0]);
    assert.deepEqual(starts, starts.map((_, i) => [i + 1, i + 1, i]), f);
    assert.deepEqual([...text.matchAll(/section:end id="s(\d+)"/g)].map(m => +m[1]), starts.map(s => s[0]), f);
  }
});
