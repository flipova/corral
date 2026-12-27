'use strict';
/**
 * The form editor of the Corral JSON files: every key of the file's contract (core/schemas.cjs, the same JSON Schema
 * the text editor validates with), filled or not, with what it does, its default and its problems; a file without a
 * contract is shown by the shape of its values. The form and the JSON are two views of one document: a change in
 * either shows in the other, undo and save are those of VS Code, and a button switches between them.
 */
const crypto = require('node:crypto');
const path = require('node:path');
const vscode = require('./ui.cjs');
const schemas = require('./schemas.cjs');
const { isFr } = require('./lang.cjs');

const VIEW = 'corral.form';

/** The kind of a Corral file from its path ('policy', 'release', 'plugin'…), or null: no contract. */
function kindOf(file) {
  const name = path.basename(file);
  if (name === 'profile.json' && path.basename(path.dirname(file)) === 'legal') return 'legal';
  return schemas.kindOfFile(name);
}

/** Indentation of a JSON text (2 when it cannot be told). */
function indentOf(text) {
  const m = /\n([ \t]+)\S/.exec(text || '');
  return m ? (m[1].includes('\t') ? '\t' : m[1].length) : 2;
}

/** The text of `data`, with the indentation and the final newline of the text it replaces. */
function textOf(data, before) {
  const out = JSON.stringify(data, null, indentOf(before));
  return out + (before === '' || /\n$/.test(before) ? '\n' : '');
}

function html(webview, root) {
  const nonce = crypto.randomBytes(18).toString('base64');
  const uri = (name) => webview.asWebviewUri(vscode.Uri.joinPath(root, 'media', name));
  return '<!doctype html><html lang="' + (isFr() ? 'fr' : 'en') + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src ' + webview.cspSource + '; script-src \'nonce-' + nonce + '\'; font-src ' + webview.cspSource + ';">'
    + '<link rel="stylesheet" href="' + uri('form.css') + '"></head><body><main id="app"></main>'
    + '<script nonce="' + nonce + '" src="' + uri('form.js') + '"></script></body></html>';
}

class FormEditor {
  constructor(context) { this.context = context; }

  resolveCustomTextEditor(document, panel) {
    panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')] };
    panel.webview.html = html(panel.webview, this.context.extensionUri);
    const kind = kindOf(document.uri.fsPath);
    const lang = isFr() ? 'fr' : 'en';
    let sent = null; // the text the form wrote last: its echo is not sent back
    const update = (force) => {
      const text = document.getText();
      if (!force && text === sent) return;
      void panel.webview.postMessage({ type: 'text', text });
    };
    const changed = vscode.workspace.onDidChangeTextDocument((e) => { if (e.document.uri.toString() === document.uri.toString() && e.contentChanges.length) update(false); });
    panel.onDidDispose(() => changed.dispose());
    panel.webview.onDidReceiveMessage(async (m) => {
      if (m?.type === 'ready') {
        void panel.webview.postMessage({ type: 'init', lang, file: vscode.workspace.asRelativePath(document.uri), kind, schema: kind ? schemas.jsonSchema(kind, lang) : null, text: document.getText() });
      } else if (m?.type === 'edit') {
        const before = document.getText();
        let after;
        try { after = textOf(m.data, before); } catch { return; }
        if (after === before) return;
        sent = after;
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(before.length)), after);
        await vscode.workspace.applyEdit(edit);
      } else if (m?.type === 'json') {
        await vscode.commands.executeCommand('vscode.openWith', document.uri, 'default', panel.viewColumn);
      } else if (m?.type === 'open' && /^https:\/\//.test(String(m.url || ''))) {
        void vscode.env.openExternal(vscode.Uri.parse(m.url));
      }
    });
  }
}

/** Opens a Corral file in the form (the JSON is one click away). */
function openForm(uri, column) {
  return vscode.commands.executeCommand('vscode.openWith', uri, VIEW, column ?? vscode.ViewColumn.Active);
}

function register(context) {
  if (typeof vscode.window?.registerCustomEditorProvider !== 'function') return []; // a host without custom editors (tests)
  return [
    vscode.window.registerCustomEditorProvider(VIEW, new FormEditor(context), { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true }),
    vscode.commands.registerCommand('corral.openAsForm', (uri) => { const u = uri instanceof vscode.Uri ? uri : vscode.window.activeTextEditor?.document.uri; if (u) return openForm(u); }),
    vscode.commands.registerCommand('corral.openAsJson', (uri) => { const u = uri instanceof vscode.Uri ? uri : vscode.window.tabGroups.activeTabGroup.activeTab?.input?.uri; if (u) return vscode.commands.executeCommand('vscode.openWith', u, 'default'); }),
  ];
}

module.exports = { register, openForm, kindOf, indentOf, textOf, VIEW };
