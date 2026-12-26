'use strict';
// The command reference of docs/terminal.md (English) and documentation/<latest>/CRL-013_terminal.md (French), written
// from core/cli.cjs, the only list of commands. node scripts/terminal-doc.cjs [--check]: with --check nothing is
// written and the exit code is 1 when a file is behind (a test does the same).
const fs = require('node:fs');
const path = require('node:path');
const cli = require('../core/cli.cjs');
const COMMANDS = cli.COMMANDS || Object.values(cli).find(v => Array.isArray(v) && v[0]?.words);

const HEAD = { en: '| Command | Role | Screen |', fr: '| Commande | Rôle | Écran |' };
const cell = text => String(text).replace(/\|/g, '\\|');
/** The groups (### first word), in the order of the first command of each. */
function reference(lang) {
  const groups = new Map();
  for (const c of COMMANDS) { const g = c.words[0]; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(c); }
  return [...groups].map(([g, list]) => '### ' + g + '\n\n' + HEAD[lang] + '\n|---|---|---|\n' +
    list.map(c => '| `' + cell(('corral ' + c.words.join(' ') + ' ' + (c.use || '')).trim()) + '` | ' + cell(c[lang]) + ' | ' + (c.screen || '') + ' |').join('\n')).join('\n\n');
}
/** The text with its reference replaced: from the first ### to the end of the section. */
function rewrite(text, lang) {
  const from = text.search(/^### /m);
  if (from < 0) throw Error('no reference section');
  const rest = text.slice(from);
  const end = rest.search(/^(?:## |<!-- corral:section:end)/m);
  return text.slice(0, from) + reference(lang) + '\n' + (end < 0 ? '' : (rest[end] === '#' ? '\n' : '') + rest.slice(end));
}
function files(root = path.join(__dirname, '..')) {
  const docs = path.join(root, 'documentation');
  const latest = fs.existsSync(docs) ? fs.readdirSync(docs).filter(v => /^v\d+\.\d+$/.test(v)).sort((a, b) => parseFloat(a.slice(1)) - parseFloat(b.slice(1))).pop() : '';
  return [[path.join(root, 'docs', 'terminal.md'), 'en'], ...(latest ? [[path.join(docs, latest, 'CRL-013_terminal.md'), 'fr']] : [])];
}
module.exports = { COMMANDS, reference, rewrite, files };

if (require.main === module) {
  let behind = 0;
  for (const [file, lang] of files()) {
    const before = fs.readFileSync(file, 'utf8'), after = rewrite(before, lang);
    if (before === after) continue;
    behind++;
    if (process.argv.includes('--check')) console.error('behind core/cli.cjs: ' + path.relative(process.cwd(), file)); else { fs.writeFileSync(file, after); console.log('written: ' + path.relative(process.cwd(), file)); }
  }
  if (behind && process.argv.includes('--check')) process.exit(1);
}
