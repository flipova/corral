'use strict';
/**
 * Skills for language models, kept in the repositories (optional): a folder with a SKILL.md whose front matter gives
 * its name and when to use it, in the format of Agent Skills (read by Claude Code, and by the assistant of Corral).
 * Found in .claude/skills/, .agents/skills/ and skills/ of each repository and of the starter folder, plus the folders
 * the user chose (`extra`); a new skill goes where the user says (.claude/skills/ is only the suggestion: Claude Code
 * reads it).
 */
const fs = require('node:fs/promises');
const path = require('node:path');

const PLACES = ['.claude/skills', '.agents/skills', 'skills'];
const NAME = /^[a-z0-9][a-z0-9-]{1,63}$/;

/** name and description from the front matter of a SKILL.md. */
function frontMatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text || ''));
  const out = {};
  if (m) for (const line of m[1].split(/\r?\n/)) { const kv = /^([\w-]+):\s*(.*)$/.exec(line); if (kv) out[kv[1]] = kv[2].replace(/^["']|["']$/g, '').trim(); }
  return out;
}

/** The skills of some folders: [{ name, description, file, scope }]. `roots`: [{ dir, scope }]. */
async function discover(roots, extra = []) {
  const out = [];
  for (const { dir, scope } of roots) {
    for (const place of [...new Set([...PLACES, ...extra.filter(validPlace)])]) {
      const base = path.join(dir, place);
      for (const e of await fs.readdir(base, { withFileTypes: true }).catch(() => [])) {
        if (!e.isDirectory()) continue;
        const file = path.join(base, e.name, 'SKILL.md');
        const text = await fs.readFile(file, 'utf8').catch(() => null);
        if (text === null) continue;
        const fm = frontMatter(text);
        out.push({ name: fm.name || e.name, description: fm.description || '', file, scope, place });
      }
    }
  }
  return out;
}

/** A folder for skills, relative to a repository: no parent, no absolute path. */
const validPlace = p => typeof p === 'string' && /^[\w.-]+(?:\/[\w.-]+)*$/.test(p) && !p.split('/').includes('..');

/** A new skill in `<place>/<name>/SKILL.md` of `dir` (place: .claude/skills by default). */
async function create(dir, { name, description, body = '', place = '.claude/skills' }) {
  if (!validPlace(place)) throw Error('Folder of the skill: a path inside the repository (for example .claude/skills).');
  if (!NAME.test(name || '')) throw Error('Skill name: lowercase letters, digits and dashes (2 to 64).');
  if (!description || description.length > 1024) throw Error('Describe in one sentence when to use the skill (at most 1024 characters).');
  const folder = path.join(dir, ...place.split('/'), name);
  const file = path.join(folder, 'SKILL.md');
  await fs.mkdir(folder, { recursive: true });
  const text = '---\nname: ' + name + '\ndescription: ' + description.replace(/\n/g, ' ') + '\n---\n\n# ' + name + '\n\n' + (body || '## When\n\n' + description + '\n\n## Steps\n\n1. …\n2. …\n\n## Checks\n\n- …\n');
  await fs.writeFile(file, text, { flag: 'wx' });
  return file;
}

module.exports = { discover, create, frontMatter, validPlace, PLACES };
