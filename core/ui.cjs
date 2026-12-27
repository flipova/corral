'use strict';
/**
 * `vscode`, with its windows shown to whoever asked. A message that comes from a phone (core/mobile.cjs) runs inside
 * `withRemote`: the questions, confirmations, choices, files and links of that work go to the phone, everything else is
 * VS Code itself. host.cjs and extension.cjs require this module in place of 'vscode' and know nothing of the phone.
 */
const { AsyncLocalStorage } = require('node:async_hooks');
const fs = require('node:fs/promises');
const vscode = require('vscode');

const store = new AsyncLocalStorage();
/** The phone the current work comes from: { view, ask(kind, payload), tell(message), file(uri, options) }, or null. */
const remote = () => store.getStore() || null;
const withRemote = (session, fn) => store.run(session, fn);
/** Out of any phone: what the person at the computer must answer (allowing a phone). */
const atComputer = fn => store.run(null, fn);

const fr = () => require('./lang.cjs').isFr();
const t = (en, text) => (fr() ? text : en);
const plain = x => (typeof x === 'string' ? { label: x } : { label: String(x?.label ?? ''), description: x?.description ? String(x.description) : '', detail: x?.detail ? String(x.detail) : '', picked: !!x?.picked, separator: x?.kind === -1 });
/** $(icon) belongs to VS Code. */
const bare = x => ({ ...x, label: x.label.replace(/\$\([\w-]+\)\s*/g, '') });

const message = tone => async (r, text, ...rest) => {
  const options = rest[0] && typeof rest[0] === 'object' && !('title' in rest[0]) ? rest.shift() : {};
  if (!rest.length && !options.modal) { r.tell({ type: 'toast', tone, text: String(text) }); return undefined; }
  const i = await r.ask('message', { text: String(text), detail: options.detail ? String(options.detail) : '', tone, buttons: rest.map(b => (typeof b === 'string' ? b : b.title)) });
  return Number.isInteger(i) ? rest[i] : undefined;
};
const windowFor = {
  showInformationMessage: message('info'), showWarningMessage: message('warn'), showErrorMessage: message('bad'),
  async showQuickPick(r, given, options = {}) {
    const items = [...await given];
    const picked = await r.ask('pick', { items: items.map(plain).map(bare), title: options.title || '', placeholder: options.placeHolder || '', many: !!options.canPickMany });
    if (!Array.isArray(picked)) return undefined;
    const chosen = picked.map(i => items[i]).filter(x => x !== undefined);
    return options.canPickMany ? chosen : chosen[0];
  },
  async showInputBox(r, options = {}) {
    const check = options.validateInput && (async value => { const e = await options.validateInput(String(value ?? '')); return e ? (typeof e === 'string' ? e : e.message) : ''; });
    const value = await r.ask('input', { title: options.title || '', prompt: options.prompt || '', placeholder: options.placeHolder || '', value: options.value || '', password: !!options.password }, check);
    return typeof value === 'string' ? value : undefined;
  },
  async showOpenDialog(r, options = {}) {
    const list = await r.ask('browse', { title: options.title || options.openLabel || '', from: options.defaultUri?.fsPath || '', files: options.canSelectFiles !== false, folders: !!options.canSelectFolders, many: !!options.canSelectMany, extensions: Object.values(options.filters || {}).flat() });
    return Array.isArray(list) && list.length ? list.map(f => vscode.Uri.file(String(f))) : undefined;
  },
  async showSaveDialog(r, options = {}) {
    const file = await r.ask('input', { title: t('Save on the computer as', 'Enregistrer sur l’ordinateur sous'), prompt: options.title || '', value: options.defaultUri?.fsPath || '' });
    return file ? vscode.Uri.file(file) : undefined;
  },
  async showTextDocument(r, given) {
    const uri = given?.uri || given;
    const onDisk = uri?.scheme === 'file';
    const text = typeof given?.getText === 'function' ? given.getText() : onDisk ? await fs.readFile(uri.fsPath, 'utf8') : '';
    r.file({ path: onDisk ? uri.fsPath : '', text });
    // what the callers do with an editor, without effect on a phone
    return { document: given, selection: undefined, revealRange() {}, edit: async () => false };
  },
  createTerminal(r, ...args) {
    if (vscode.standalone) return vscode.window.createTerminal(...args); // it shows on the page by itself
    r.tell({ type: 'toast', tone: 'info', text: t('Opened in a terminal of VS Code, on the computer.', 'Ouvert dans un terminal de VS Code, sur l’ordinateur.') });
    return vscode.window.createTerminal(...args);
  },
  async withProgress(r, options, task) {
    const source = new vscode.CancellationTokenSource();
    const title = String(options?.title || '');
    r.tell({ type: 'mobile:progress', title, text: '' });
    try { return await task({ report: p => r.tell({ type: 'mobile:progress', title, text: String(p?.message || '') }) }, source.token); } finally { r.tell({ type: 'mobile:progress', title, done: true }); source.dispose?.(); }
  },
};
const SCREEN_OF = { 'corral.open': 'home', 'corral.fleet': 'fleet', 'corral.conformity': 'conformity', 'corral.environment': 'env', 'corral.vault': 'vault', 'corral.commands': 'commands', 'corral.miniTerminal': 'terminal', 'corral.mobile': 'mobile' };
const commandsFor = {
  async executeCommand(r, id, ...args) {
    if (id === 'setContext') return vscode.commands.executeCommand(id, ...args);
    if (SCREEN_OF[id]) { r.tell({ type: 'navigate', screen: typeof args[0] === 'string' ? args[0] : SCREEN_OF[id] }); return undefined; }
    if (/^markdown\.showPreview/.test(id)) return undefined; // the file itself is already on the phone
    if (id === 'vscode.openWith') { await windowFor.showTextDocument(r, args[0]); return undefined; } // the form of a JSON file: its text
    if (/^reveal/.test(id) && args[0]?.fsPath) { r.tell({ type: 'mobile:explore', path: args[0].fsPath }); return undefined; }
    if (vscode.standalone && id === 'vscode.openFolder') { const at = args[0] || (await windowFor.showOpenDialog(r, { canSelectFolders: true, canSelectFiles: false }))?.[0]; return at && vscode.commands.executeCommand(id, at); }
    r.tell({ type: 'toast', tone: 'info', text: t('This opens on the computer only.', 'Ceci s’ouvre sur l’ordinateur seulement.') });
    return undefined;
  },
};
const envFor = {
  async openExternal(r, uri) {
    const url = uri?.toString?.(true) || String(uri);
    if (/^https?:\/\//.test(url)) { r.tell({ type: 'mobile:link', url }); return true; }
    if (uri?.scheme === 'file' && /\.(html|md|txt|json|csv)$/i.test(uri.fsPath)) { r.file({ path: uri.fsPath, text: await fs.readFile(uri.fsPath, 'utf8'), readonly: true }); return true; }
    r.tell({ type: 'toast', tone: 'info', text: t('This opens on the computer only.', 'Ceci s’ouvre sur l’ordinateur seulement.') });
    return false;
  },
  clipboard(r) { return { writeText: async text => { r.tell({ type: 'mobile:copy', text: String(text) }); }, readText: async () => '' }; },
};

/** Reads through to `vscode` at each access (a mock replaced in a test, a getter), the functions above for a phone. */
const through = (target, own) => new Proxy({}, {
  get(_t, key) {
    const r = own[key] && remote();
    if (!r) return target()[key];
    return key === 'clipboard' ? own[key](r) : (...args) => own[key](r, ...args);
  },
  set(_t, key, value) { target()[key] = value; return true; },
  has: (_t, key) => key in target(),
});
const layers = { window: through(() => vscode.window, windowFor), commands: through(() => vscode.commands, commandsFor), env: through(() => vscode.env, envFor) };
module.exports = new Proxy({}, {
  get: (_t, key) => layers[key] || ({ remote, withRemote, atComputer })[key] || vscode[key],
  has: (_t, key) => key in vscode,
});
