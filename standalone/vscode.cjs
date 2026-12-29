'use strict';
/**
 * What Corral uses of VS Code, without VS Code: the settings, the memory, the secrets, the files, the terminals. The
 * windows are those of the page (core/ui.cjs, core/mobile.cjs): here, what nobody asked is a message to every page.
 * Everything is kept in one folder (`home`), readable by its owner only.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const nothing = () => ({ dispose() {} });
class EventEmitter {
  constructor() { this.l = new Set(); this.event = (f, self, bag) => { const g = self ? f.bind(self) : f; this.l.add(g); const d = { dispose: () => this.l.delete(g) }; bag?.push?.(d); return d; }; }
  fire(x) { for (const f of [...this.l]) try { f(x); } catch (e) { console.error(e); } }
  dispose() { this.l.clear(); }
}
class Uri {
  constructor(scheme, authority, p, rest = '') { Object.assign(this, { scheme, authority, path: p, fsPath: scheme === 'file' ? path.normalize(p) : p, rest }); }
  static file(p) { return new Uri('file', '', path.resolve(String(p))); }
  static parse(text) { const m = /^([a-z][\w+.-]*):(?:\/\/([^/?#]*))?([^?#]*)(.*)$/i.exec(String(text)); return m ? new Uri(m[1], m[2] || '', m[1] === 'file' ? decodeURIComponent(m[3]) : m[3], m[4]) : Uri.file(text); }
  static joinPath(base, ...parts) { return base.scheme === 'file' ? Uri.file(path.join(base.fsPath, ...parts)) : new Uri(base.scheme, base.authority, path.posix.join(base.path, ...parts)); }
  toString() { return this.scheme === 'file' ? 'file://' + encodeURI(this.path) : this.scheme + '://' + this.authority + this.path + this.rest; }
}
class Position { constructor(line, character) { this.line = line; this.character = character; } }
class Range { constructor(start, end) { this.start = start; this.end = end; } }
class WorkspaceEdit { constructor() { this.edits = []; } replace(uri, range, text) { this.edits.push({ uri, range, text }); } insert(uri, at, text) { this.edits.push({ uri, range: new Range(at, at), text }); } }
class CancellationTokenSource {
  constructor() { const e = new EventEmitter(); this.token = { isCancellationRequested: false, onCancellationRequested: e.event }; this.cancel = () => { if (!this.token.isCancellationRequested) { this.token.isCancellationRequested = true; e.fire(); } }; this.dispose = () => e.dispose(); }
}

function createVscode({ home, defaults = {}, version = '' }) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const at = f => path.join(home, f);
  const read = (f, dflt) => { try { return JSON.parse(fs.readFileSync(at(f), 'utf8')); } catch { return dflt; } };
  const write = (f, value) => { const tmp = at(f) + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, typeof value === 'string' ? value : JSON.stringify(value, null, 1), { mode: 0o600 }); fs.renameSync(tmp, at(f)); };
  const settings = read('settings.json', {});
  const memento = file => { const data = read(file, {}); return { get: (k, d) => (Object.hasOwn(data, k) ? data[k] : d), keys: () => Object.keys(data), update: async (k, v) => { if (v === undefined) delete data[k]; else data[k] = v; write(file, data); }, setKeysForSync() {} }; };
  const secrets = createSecrets(home);
  const events = { config: new EventEmitter(), folders: new EventEmitter(), saved: new EventEmitter(), closed: new EventEmitter(), opened: new EventEmitter(), written: new EventEmitter() };
  /** Set by the start: speaks to every page open. */
  const page = { tell() {} };

  // ---- terminals: a program, what it writes, what is typed --------------------------------------------------------------
  const terminals = new Map();
  const pty = ['/usr/bin/script', path.join(process.env.PREFIX || '/usr', 'bin', 'script')].find(f => fs.existsSync(f));
  function createTerminal(options = {}, shellPath) {
    const o = typeof options === 'string' ? { name: options, shellPath } : options;
    if (o.pty) return { name: o.name, show: () => page.tell({ type: 'navigate', screen: 'terminal' }), sendText() {}, dispose() {} }; // Corral's own command line has its screen
    const id = crypto.randomUUID(), shell = o.shellPath || process.env.SHELL || 'sh', args = [].concat(o.shellArgs || []);
    const quoted = [shell, ...args].map(x => "'" + String(x).replace(/'/g, "'\\''") + "'").join(' ');
    // `script` gives the program a terminal of its own: it asks its questions and shows its progress
    const child = pty ? spawn(pty, ['-qefc', quoted, '/dev/null'], { cwd: o.cwd?.fsPath || o.cwd || workspace(), env: { ...process.env, TERM: 'xterm', COLUMNS: '200', LINES: '30', ...o.env }, detached: true }) : spawn(shell, args, { cwd: o.cwd?.fsPath || o.cwd || workspace(), env: { ...process.env, TERM: 'dumb', ...o.env }, detached: true });
    const t = { id, name: String(o.name || path.basename(shell)), text: '', on: true, exitStatus: undefined };
    const data = d => { const s = d.toString('utf8'); t.text = (t.text + s).slice(-200000); page.tell({ type: 'mobile:term', id, data: s }); events.written.fire(t); };
    child.stdout.on('data', data); child.stderr.on('data', data); child.stdin.on('error', () => {});
    const end = code => { if (!t.on) return; t.on = false; t.exitStatus = { code }; page.tell({ type: 'mobile:term', id, end: code ?? 1 }); events.closed.fire(t); };
    child.on('error', e => { data(e.message + '\n'); end(127); }); child.on('close', end);
    Object.assign(t, {
      processId: Promise.resolve(child.pid), show: () => page.tell({ type: 'mobile:terms', open: id, list: list() }), hide() {},
      sendText: (x, enter = true) => { if (t.on) child.stdin.write(String(x) + (enter ? '\n' : '')); },
      interrupt: () => { if (pty) t.sendText('\x03', false); else try { process.kill(-child.pid, 'SIGINT'); } catch { /* ended */ } },
      dispose: () => { try { process.kill(-child.pid, 'SIGHUP'); } catch { /* ended */ } terminals.delete(id); page.tell({ type: 'mobile:terms', list: list() }); },
    });
    terminals.set(id, t); events.opened.fire(t);
    for (const old of [...terminals.values()].filter(x => !x.on).slice(0, -5)) terminals.delete(old.id);
    return t;
  }
  const list = () => [...terminals.values()].map(t => ({ id: t.id, name: t.name, on: t.on }));
  function onTerminal(m, tell) {
    const t = terminals.get(m.id);
    if (m.type === 'mobile:term:new') createTerminal({ name: 'shell', cwd: m.cwd }).show();
    else if (m.type === 'mobile:term:list') tell({ type: 'mobile:terms', list: list() });
    else if (!t) tell({ type: 'mobile:terms', list: list() });
    else if (m.type === 'mobile:term:open') tell({ type: 'mobile:term', id: t.id, name: t.name, all: t.text, end: t.on ? undefined : t.exitStatus?.code ?? 1 });
    else if (m.type === 'mobile:term:in') t.sendText(String(m.text ?? ''), m.enter !== false);
    else if (m.type === 'mobile:term:stop') t.interrupt();
    else if (m.type === 'mobile:term:close') t.dispose();
  }

  // ---- files -----------------------------------------------------------------------------------------------------------
  const workspace = () => settings['workspace'] || defaults.workspace;
  const folders = () => { const dir = workspace(); return fs.existsSync(dir) ? [{ uri: Uri.file(dir), name: path.basename(dir), index: 0 }] : []; };
  const documentOf = (uri, text, languageId = '') => {
    const lines = () => text.split('\n');
    return { uri, languageId, isDirty: false, isUntitled: uri.scheme !== 'file', fileName: uri.fsPath, getText: () => text, save: async () => true, lineCount: lines().length,
      positionAt: n => { const before = text.slice(0, n).split('\n'); return new Position(before.length - 1, before.at(-1).length); }, offsetAt: p => lines().slice(0, p.line).reduce((a, l) => a + l.length + 1, 0) + p.character };
  };
  const openTextDocument = async x => (x instanceof Uri || typeof x === 'string' ? documentOf(x instanceof Uri ? x : Uri.file(x), await fs.promises.readFile(x.fsPath || x, 'utf8')) : documentOf(new Uri('untitled', '', 'untitled'), x?.content || '', x?.language));
  async function applyEdit(edit) {
    const byFile = new Map(); for (const e of edit.edits) (byFile.get(e.uri.fsPath) || byFile.set(e.uri.fsPath, []).get(e.uri.fsPath)).push(e);
    for (const [file, list2] of byFile) { let doc = await openTextDocument(Uri.file(file)); for (const e of list2) { const text = doc.getText(); doc = documentOf(doc.uri, text.slice(0, doc.offsetAt(e.range.start)) + e.text + text.slice(doc.offsetAt(e.range.end))); } await fs.promises.writeFile(file, doc.getText()); events.saved.fire(doc); }
    return true;
  }
  /** `**` + `/{a,b.*.json}`: the names, watched in the starter folder and its first level (what Corral watches). */
  function createFileSystemWatcher(pattern) {
    const names = /\{(.+)\}/.exec(String(pattern))?.[1].split(',') || [path.basename(String(pattern))];
    const tests = names.map(n => new RegExp('^' + n.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'));
    const change = new EventEmitter(), known = new Map(); let first = true;
    const look = async () => {
      const dir = workspace(), now = new Map();
      for (const d of [dir, ...await fs.promises.readdir(dir, { withFileTypes: true }).then(l => l.filter(e => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map(e => path.join(dir, e.name)), () => [])])
        for (const f of await fs.promises.readdir(d).catch(() => [])) if (tests.some(x => x.test(f))) { const st = await fs.promises.stat(path.join(d, f)).catch(() => null); if (st) now.set(path.join(d, f), st.mtimeMs + ':' + st.size); }
      const touched = [...new Set([...now.keys(), ...known.keys()])].filter(f => now.get(f) !== known.get(f));
      known.clear(); for (const [k, v] of now) known.set(k, v);
      if (!first) for (const f of touched) change.fire(Uri.file(f));
      first = false;
    };
    const timer = setInterval(() => look().catch(() => {}), 4000); timer.unref(); void look().catch(() => {});
    return { onDidChange: change.event, onDidCreate: nothing, onDidDelete: nothing, dispose: () => { clearInterval(timer); change.dispose(); } };
  }
  async function remove(uri, { recursive, useTrash } = {}) {
    if (!useTrash) return fs.promises.rm(uri.fsPath, { recursive: !!recursive });
    const bin = path.join(workspace(), '.corral-trash'); await fs.promises.mkdir(bin, { recursive: true });
    return fs.promises.rename(uri.fsPath, path.join(bin, new Date().toISOString().replace(/[:.]/g, '-') + '-' + path.basename(uri.fsPath)));
  }
  /** Another workspace: the guided setup made one, or a folder was chosen. */
  async function openFolder(uri) { const p = uri?.fsPath; if (!p) return; const dir = /\.code-workspace$/.test(p) ? path.dirname(p) : p; settings.workspace = dir; write('settings.json', settings); events.folders.fire({ added: [], removed: [] }); page.tell({ type: 'toast', tone: 'ok', text: dir }); }

  const say = tone => async (text, ...rest) => { if (!rest.some(x => typeof x === 'string')) page.tell({ type: 'toast', tone, text: String(text) }); return undefined; };
  const never = async () => undefined;
  const commands = new Map();
  const vscode = {
    standalone: true, version, EventEmitter, Uri, Position, Range, WorkspaceEdit, CancellationTokenSource, Disposable: class { constructor(f) { this.dispose = f; } static from(...list2) { return { dispose: () => list2.forEach(x => x?.dispose?.()) }; } },
    TreeItem: class { constructor(label) { this.label = label; } }, ThemeIcon: class { constructor(id) { this.id = id; } }, TerminalProfile: class { constructor(o) { this.options = o; } }, RelativePattern: class { constructor(base, pattern) { this.base = base; this.pattern = pattern; } toString() { return this.pattern; } },
    ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 }, ViewColumn: { Active: -1, Beside: -2, One: 1 }, StatusBarAlignment: { Left: 1, Right: 2 }, ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 }, TerminalLocation: { Panel: 1, Editor: 2 }, TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 }, QuickPickItemKind: { Separator: -1, Default: 0 },
    env: { language: process.env.LANG || 'en', appName: 'Corral', openExternal: async uri => { page.tell({ type: 'mobile:link', url: String(uri) }); return true; }, clipboard: { writeText: async text => page.tell({ type: 'mobile:copy', text }), readText: async () => '' } },
    commands: { registerCommand: (id, f) => { commands.set(id, f); return { dispose: () => commands.delete(id) }; }, executeCommand: async (id, ...args) => { if (id === 'vscode.openFolder') return openFolder(args[0]); return commands.get(id)?.(...args); } },
    tasks: { fetchTasks: async () => [], executeTask: never },
    workspace: {
      isTrusted: true, workspaceFile: undefined, textDocuments: [], get workspaceFolders() { return folders(); }, asRelativePath: x => path.relative(workspace(), x.fsPath || x),
      getConfiguration: (section = '') => { const key = k => (section === 'corral' ? k : section + '.' + k); return { get: (k, d) => settings[key(k)] ?? defaults[key(k)] ?? d, has: k => key(k) in settings, inspect: k => ({ key: k, globalValue: settings[key(k)], defaultValue: defaults[key(k)] }), update: async (k, v) => { if (v === undefined) delete settings[key(k)]; else settings[key(k)] = v; write('settings.json', settings); events.config.fire({ affectsConfiguration: s => ('corral.' + key(k)).startsWith(s) }); } }; },
      createFileSystemWatcher, updateWorkspaceFolders: () => { queueMicrotask(() => events.folders.fire({ added: [], removed: [] })); return true; }, onDidChangeWorkspaceFolders: events.folders.event, onDidChangeConfiguration: events.config.event, onDidSaveTextDocument: events.saved.event, onDidChangeTextDocument: nothing,
      openTextDocument, applyEdit, findFiles: async () => [], fs: { delete: remove, readFile: u => fs.promises.readFile(u.fsPath), writeFile: (u, d) => fs.promises.writeFile(u.fsPath, d) },
    },
    window: {
      showInformationMessage: say('info'), showWarningMessage: say('warn'), showErrorMessage: say('bad'), showQuickPick: never, showInputBox: never, showOpenDialog: never, showSaveDialog: never, showTextDocument: never,
      withProgress: async (_o, task) => task({ report() {} }, new CancellationTokenSource().token), createTerminal, get terminals() { return [...terminals.values()].filter(x => x.on); }, onDidOpenTerminal: events.opened.event, onDidCloseTerminal: events.closed.event, onDidWriteTerminal: events.written.event, tabGroups: { all: [] },
      createStatusBarItem: () => ({ show() {}, hide() {}, dispose() {} }), registerTreeDataProvider: nothing, registerTerminalProfileProvider: nothing, createWebviewPanel: () => { throw Error('No window here.'); },
    },
  };
  return { vscode, page, secrets, settings, onTerminal, saved: file => events.saved.fire({ uri: Uri.file(file) }), workspace, setSettings: s => { Object.assign(settings, s); write('settings.json', settings); },
    context: { subscriptions: [], extensionUri: null, globalStorageUri: Uri.file(at('storage')), workspaceState: memento('workspace.json'), globalState: memento('global.json'), secrets } };
}

/** Secrets in a file, encrypted by a key in another one: both 0600, in the folder of the app, that other apps cannot read. */
function createSecrets(home) {
  const file = path.join(home, 'secrets'), keyFile = path.join(home, 'secrets.key'), changed = new EventEmitter();
  const key = () => { try { return fs.readFileSync(keyFile); } catch { fs.mkdirSync(home, { recursive: true, mode: 0o700 }); const k = crypto.randomBytes(32); fs.writeFileSync(keyFile, k, { mode: 0o600 }); return k; } };
  const all = () => { let raw; try { raw = fs.readFileSync(file); } catch { return {}; } const d = crypto.createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12)); d.setAuthTag(raw.subarray(12, 28)); return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8')); };
  const save = data => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv), body = Buffer.concat([c.update(JSON.stringify(data)), c.final()]); const tmp = file + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, Buffer.concat([iv, c.getAuthTag(), body]), { mode: 0o600 }); fs.renameSync(tmp, file); };
  return { get: async k => all()[k], store: async (k, v) => { const d = all(); d[k] = String(v); save(d); changed.fire({ key: k }); }, delete: async k => { const d = all(); delete d[k]; save(d); changed.fire({ key: k }); }, onDidChange: changed.event, all };
}
module.exports = { createVscode, createSecrets };
