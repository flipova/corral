// A small vscode stand-in, enough to run host.cjs handlers in Node.
const Module = require('module');
const path = require('path');
const settings = { theme: 'auto', style: 'organization', starter: '' };
const listeners = () => ({ dispose() {} });
class EventEmitter { constructor() { this.l = []; this.event = f => { this.l.push(f); return listeners(); }; } fire(x) { this.l.forEach(f => f(x)); } dispose() {} }
const vscode = {
  EventEmitter, ConfigurationTarget: { Global: 1, Workspace: 2 },
  Uri: { file: p => ({ scheme: 'file', fsPath: p, path: p }), parse: u => ({ toString: () => u }), joinPath: (u, ...p) => ({ fsPath: path.join(u.fsPath, ...p) }) },
  workspace: { workspaceFolders: [], workspaceFile: undefined, textDocuments: [], getConfiguration: () => ({ get: k => settings[k], update: async (k, v) => { settings[k] = v; } }), createFileSystemWatcher: () => ({ onDidChange: listeners, onDidCreate: listeners, onDidDelete: listeners, dispose() {} }), onDidChangeWorkspaceFolders: listeners, onDidChangeConfiguration: listeners, updateWorkspaceFolders: () => true, isTrusted: true },
  window: { showWarningMessage: async (...a) => a[2], showInformationMessage: async () => undefined, showQuickPick: async i => i[0], showInputBox: async () => undefined, createTerminal: () => ({ show() {}, sendText() {} }), onDidCloseTerminal: listeners, withProgress: async (o, f) => f({ report() {} }, { isCancellationRequested: false, onCancellationRequested: listeners }), showTextDocument: async () => ({}) },
  commands: { executeCommand: async () => undefined }, env: { language: 'fr', openExternal: async () => true },
  CancellationTokenSource: class { constructor() { this.token = { isCancellationRequested: false, onCancellationRequested: listeners }; } cancel() {} dispose() {} },
  ProgressLocation: { Notification: 15 },
};
const orig = Module._load;
Module._load = function (req, ...rest) { return req === 'vscode' ? vscode : orig.call(this, req, ...rest); };
const secrets = new Map();
const state = new Map();
const context = { secrets: { get: async k => secrets.get(k), store: async (k, v) => secrets.set(k, v), delete: async k => secrets.delete(k) }, workspaceState: { get: (k, d) => state.get(k) ?? d, update: async (k, v) => state.set(k, v) }, globalState: { get: (k, d) => state.get(k) ?? d, update: async (k, v) => state.set(k, v) }, subscriptions: [], extensionUri: { fsPath: require('path').join(__dirname, '..', '..') } };
module.exports = { vscode, settings, context };
