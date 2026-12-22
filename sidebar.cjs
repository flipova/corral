'use strict';
/*
 * The Corral icon of the activity bar opens Corral in the editor area, and only there: when its view becomes
 * visible, the panel opens (or comes to the front) and the side bar closes again. The view itself only holds a
 * link, for the rare case where the side bar stays open.
 */
const vscode = require('vscode');

function createSidebar(context, host, open) {
  const fr = String(vscode.env.language || '').startsWith('fr');
  const toCenter = async () => {
    await open();
    await vscode.commands.executeCommand('workbench.action.closeSidebar').then(undefined, () => undefined);
  };
  const provider = {
    resolveWebviewView(view) {
      view.webview.options = { enableScripts: false, enableCommandUris: ['corral.open'] };
      view.webview.html = '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\';"><style>body{font:13px var(--vscode-font-family);color:var(--vscode-descriptionForeground);padding:12px 14px}a{color:var(--vscode-textLink-foreground)}</style></head><body>'
        + (fr ? 'Corral s’ouvre dans la zone centrale. <a href="command:corral.open">Ouvrir Corral</a>' : 'Corral opens in the editor area. <a href="command:corral.open">Open Corral</a>') + '</body></html>';
      const sub = view.onDidChangeVisibility(() => { if (view.visible) toCenter(); });
      view.onDidDispose(() => sub.dispose());
      if (view.visible) toCenter();
    },
  };
  return vscode.window.registerWebviewViewProvider('corral.fleet', provider);
}

module.exports = { createSidebar };
