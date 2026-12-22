'use strict';
/**
 * The Corral workspace, as the CLI lays it out:
 *
 *   <workspace>/                 where the repositories are cloned (CORRAL_WORKSPACE, or the parent of the starter)
 *     <starter>/                 the folder that holds repos.txt, corral.env, corral.vault and the corral.*.json files
 *     <repo-a>/ <repo-b>/ …      one clone per line of repos.txt
 *
 * repos.txt: one repository name per line; a leading `#` disables the line (kept as a comment), blank lines and other
 * comments are preserved exactly. Every change here returns the new text: nothing is lost when the file is rewritten.
 */
const fs = require('node:fs/promises');
const path = require('node:path');

const REPO_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const FILES = { repos: 'repos.txt', env: 'corral.env', vault: 'corral.vault' };

/** One parsed line of repos.txt. */
function parseLine(raw, index) {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: 'blank', raw, index };
  if (REPO_NAME.test(trimmed)) return { kind: 'repo', raw, index, name: trimmed, enabled: true };
  const disabled = /^#\s*([A-Za-z0-9][A-Za-z0-9._-]{0,99})\s*$/.exec(trimmed);
  if (disabled) return { kind: 'repo', raw, index, name: disabled[1], enabled: false };
  return { kind: 'comment', raw, index };
}

function parseRepos(text) {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  const rows = lines.map(parseLine);
  const seen = new Set();
  for (const row of rows) {
    if (row.kind !== 'repo') continue;
    const key = row.name.toLowerCase();
    row.duplicate = seen.has(key);
    seen.add(key);
  }
  return { eol, rows };
}

const serialize = ({ eol, rows }) => rows.map(r => r.raw).join(eol) + eol;
const repos = text => parseRepos(text).rows.filter(r => r.kind === 'repo' && !r.duplicate);

function assertName(name) {
  if (typeof name !== 'string' || !REPO_NAME.test(name)) throw Error('Invalid repository name: letters, digits, dot, dash and underscore only.');
}

/** Pure edits of repos.txt: each returns { text, changed }. */
const edit = {
  add(text, name) {
    assertName(name);
    const model = parseRepos(text);
    const found = model.rows.find(r => r.kind === 'repo' && r.name.toLowerCase() === name.toLowerCase());
    if (found && found.enabled) return { text, changed: false };
    if (found) { found.raw = found.name; return { text: serialize(model), changed: true }; }
    model.rows.push({ kind: 'repo', raw: name, name, enabled: true });
    return { text: serialize(model), changed: true };
  },
  remove(text, name) {
    const model = parseRepos(text);
    const before = model.rows.length;
    model.rows = model.rows.filter(r => !(r.kind === 'repo' && r.name.toLowerCase() === String(name).toLowerCase()));
    return { text: serialize(model), changed: model.rows.length !== before };
  },
  toggle(text, name, enabled) {
    const model = parseRepos(text);
    const row = model.rows.find(r => r.kind === 'repo' && r.name.toLowerCase() === String(name).toLowerCase());
    if (!row || row.enabled === enabled) return { text, changed: false };
    row.raw = enabled ? row.name : '# ' + row.name;
    return { text: serialize(model), changed: true };
  },
  move(text, name, step) {
    const model = parseRepos(text);
    const repoRows = model.rows.map((r, i) => [r, i]).filter(([r]) => r.kind === 'repo');
    const at = repoRows.findIndex(([r]) => r.name.toLowerCase() === String(name).toLowerCase());
    const to = at + (step < 0 ? -1 : 1);
    if (at < 0 || to < 0 || to >= repoRows.length) return { text, changed: false };
    const a = repoRows[at][1], b = repoRows[to][1];
    [model.rows[a], model.rows[b]] = [model.rows[b], model.rows[a]];
    return { text: serialize(model), changed: true };
  },
};

async function exists(file) { try { await fs.stat(file); return true; } catch { return false; } }
async function readText(file) { try { return await fs.readFile(file, 'utf8'); } catch { return null; } }

/** Atomic write: a temporary file next to the target, then a rename (an interrupted write leaves the old file). */
async function writeAtomic(file, text, mode) {
  const tmp = file + '.' + process.pid + '.' + Date.now().toString(36) + '.tmp';
  await fs.writeFile(tmp, text, mode ? { mode } : undefined);
  try { await fs.rename(tmp, file); } catch (e) { await fs.rm(tmp, { force: true }); throw e; }
}

/**
 * Finds the starter: a folder with repos.txt, among the workspace folders and their direct children (the parent of
 * the clones is often the folder opened in VS Code). The first found wins; `hint` (a setting) is tried first.
 */
async function findStarter(folders, hint) {
  const candidates = [];
  if (hint) candidates.push(hint);
  for (const f of folders) {
    candidates.push(f);
    try {
      for (const e of await fs.readdir(f, { withFileTypes: true }))
        if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules') candidates.push(path.join(f, e.name));
    } catch { /* unreadable folder */ }
    candidates.push(path.dirname(f));
  }
  for (const dir of candidates) if (await exists(path.join(dir, FILES.repos))) return path.resolve(dir);
  return null;
}

/** Where everything is, from the starter and corral.env's CORRAL_WORKSPACE (relative to the starter). */
function layout(starter, env = {}) {
  const ws = env.CORRAL_WORKSPACE ? path.resolve(starter, env.CORRAL_WORKSPACE) : path.dirname(starter);
  return {
    starter,
    workspace: ws,
    repos: path.join(starter, FILES.repos),
    env: path.join(starter, FILES.env),
    vault: path.join(starter, FILES.vault),
    home: path.join(starter, '.corral'),
    out: env.CORRAL_OUT ? path.resolve(ws, env.CORRAL_OUT) : path.join(starter, '.corral', 'out'),
    workspaceFile: path.join(ws, (env.CORRAL_ORG || path.basename(starter)) + '.code-workspace'),
  };
}

/** Folders of the workspace that are not listed (strays) and listed repos with no folder. */
async function compareWorkspace(where, listed) {
  const names = new Set(listed.map(r => r.name.toLowerCase()));
  const strays = [];
  try {
    for (const e of await fs.readdir(where.workspace, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      const full = path.join(where.workspace, e.name);
      if (path.resolve(full) === path.resolve(where.starter)) continue;
      if (!names.has(e.name.toLowerCase()) && await exists(path.join(full, '.git'))) strays.push(e.name);
    }
  } catch { /* no workspace yet */ }
  return strays;
}

/** The VS Code workspace file: the workspace root and the starter (the CLI writes the same, plus nothing else). */
function workspaceJson(where, listed) {
  const rel = p => path.relative(path.dirname(where.workspaceFile), p).split(path.sep).join('/') || '.';
  const folders = [{ path: rel(where.starter), name: 'starter' }];
  for (const r of listed.filter(x => x.enabled)) folders.push({ path: rel(path.join(where.workspace, r.name)) });
  return JSON.stringify({ folders }, null, 2) + '\n';
}

/**
 * The text of a JSON with comments as plain JSON, every character at its place: comments and trailing commas become
 * spaces, so the line and column of an error are those of the file.
 */
function jsoncToJson(text) {
  const out = text.split('');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { let j = i + 1; while (j < text.length && text[j] !== '"' && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1; i = j; continue; }
    if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') out[i++] = ' '; continue; }
    if (c === '/' && text[i + 1] === '*') { const end = text.indexOf('*/', i + 2); const stop = end < 0 ? text.length : end + 2; for (; i < stop; i++) if (text[i] !== '\n') out[i] = ' '; i--; continue; }
  }
  // trailing commas (outside strings): a comma followed by blanks and ] or }
  const flat = out.join('');
  let inStr = false;
  for (let i = 0; i < flat.length; i++) {
    const c = flat[i];
    if (c === '"' && flat[i - 1] !== '\\') inStr = !inStr;
    if (!inStr && c === ',') { let j = i + 1; while (/\s/.test(flat[j] || '')) j++; if (flat[j] === ']' || flat[j] === '}') out[i] = ' '; }
  }
  return out.join('');
}
/** JSON with comments and trailing commas (what VS Code accepts in a .code-workspace), read without running anything. */
function parseJsonc(text) {
  try { return JSON.parse(jsoncToJson(text)); }
  catch (e) {
    const at = +(/position (\d+)/.exec(e.message)?.[1] ?? -1);
    if (at < 0) throw e;
    const line = text.slice(0, at).split('\n').length;
    const excerpt = text.split('\n')[line - 1]?.trim().slice(0, 80) || '';
    const err = new Error(e.message.replace(/ in JSON at position \d+.*$/, '') + ' (line ' + line + (excerpt ? ': ' + excerpt : '') + ')');
    err.position = at; err.line = line;
    throw err;
  }
}
/**
 * A damaged workspace file mended where the damage is a missing comma (two folders, two properties side by side, as
 * left by two writes at once): the comma goes after the previous value, nothing else moves. Null when it is not that.
 */
function repairJsonc(text) {
  let cur = String(text);
  for (let n = 0; n < 50; n++) {
    try { JSON.parse(jsoncToJson(cur)); return cur; } catch (e) {
      if (!/Expected ',' or '[\]}]' after (array element|property value)/.test(e.message)) return null;
      const at = +(/position (\d+)/.exec(e.message)?.[1] ?? -1);
      if (at < 0) return null;
      const flat = jsoncToJson(cur);
      let k = at - 1; while (k >= 0 && /\s/.test(flat[k])) k--;
      if (k < 0 || flat[k] === ',') return null;
      cur = cur.slice(0, k + 1) + ',' + cur.slice(k + 1);
    }
  }
  return null;
}

/**
 * The workspace file brought in step, keeping what belongs to the person: its settings, extensions, launch and tasks,
 * the order of its folders, their names, and the folders that are not repositories of the fleet. Fleet repositories
 * come and go with repos.txt (enabled and cloned); `added` are folders opened in VS Code meanwhile.
 * Returns { text, folders } or null when the current file cannot be read as JSON (then it is left as it is).
 */
function mergeWorkspace(where, currentText, fleet, added = [], keep = []) {
  const base = path.dirname(where.workspaceFile);
  const rel = p => path.relative(base, p).split(path.sep).join('/') || '.';
  const abs = p => path.resolve(base, p);
  const key = p => path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();
  let data = { folders: [] };
  if (currentText) { try { data = parseJsonc(currentText); } catch { return null; } }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const fleetDirs = new Map(fleet.map(r => [key(path.join(where.workspace, r.name)), r]));
  // a repository is in the workspace when it is enabled and its folder is there (cloned, or a plain folder); `keep`
  // (the assets pack found) always is
  const wanted = new Set([...fleet.filter(r => r.enabled && (r.cloned || r.folder)).map(r => key(path.join(where.workspace, r.name))), ...keep.map(key)]);
  const folders = [];
  const seen = new Set();
  const push = f => { const k = key(abs(f.path)); if (seen.has(k)) return; seen.add(k); folders.push(f); };
  push({ path: rel(where.starter), name: 'starter' });
  for (const f of Array.isArray(data.folders) ? data.folders : []) {
    if (!f || typeof f.path !== 'string') { if (f && typeof f.uri === 'string') folders.push(f); continue; }
    const k = key(abs(f.path));
    if (k === key(where.starter)) { if (f.name) folders[0] = { ...f, path: rel(where.starter) }; continue; }
    if (fleetDirs.has(k) && !wanted.has(k)) continue; // disabled or not cloned
    // a direct child of the workspace folder that repos.txt no longer lists (removed): it leaves the workspace too
    if (!fleetDirs.has(k) && !wanted.has(k) && path.dirname(k) === key(where.workspace) && k !== key(where.starter)) continue;
    push(f);
  }
  for (const k of wanted) if (!seen.has(k)) push({ path: rel(fleetDirs.get(k) ? path.join(where.workspace, fleetDirs.get(k).name) : keep.find(d => key(d) === k) || k) });
  for (const dir of added) { const k = key(dir); if (!(fleetDirs.has(k) && !wanted.has(k))) push({ path: rel(dir) }); }
  const text = JSON.stringify({ ...data, folders }, null, 2) + '\n';
  return { text, folders: folders.filter(f => typeof f.path === 'string').map(f => abs(f.path)) };
}

module.exports = { REPO_NAME, FILES, parseRepos, serialize, repos, edit, findStarter, layout, compareWorkspace, workspaceJson, mergeWorkspace, parseJsonc, repairJsonc, jsoncToJson, writeAtomic, readText, exists, assertName };
