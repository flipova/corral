'use strict';
/*
 * The side bar of Corral (activity bar icon): quick actions, then the plugins that are enabled with their commands.
 * A click on an action runs the Corral command; a click on a command of a plugin runs it (a table or a graph it
 * returns opens in a tab of its own), or opens the Plugins screen when the command asks for values first.
 * Corral itself still opens in the editor area.
 */
const vscode = require('vscode');
const isFr = () => require('./core/lang.cjs').isFr();

const ACTIONS = [
  ['corral.open', 'corral-mark', 'Open Corral', 'Ouvrir Corral'],
  ['corral.fleet', 'repo', 'Fleet', 'Flotte'],
  ['corral.pullAll', 'sync', 'Pull all', 'Tout mettre à jour'],
  ['corral.fetchAll', 'cloud-download', 'Fetch all', 'Tout récupérer'],
  ['corral.cloneAll', 'repo-clone', 'Clone missing', 'Cloner les manquants'],
  ['corral.doctor', 'pulse', 'Doctor', 'Diagnostic'],
  ['corral.vault', 'lock', 'Vault', 'Coffre'],
  ['corral.environment', 'settings', 'Environment', 'Environnement'],
  ['corral.terminal', 'terminal', 'Terminal', 'Terminal'],
  ['corral.commands', 'list-unordered', 'Commands', 'Commandes'],
];

function createSidebar(context, host) {
  const actions = {
    getTreeItem: x => x,
    getChildren: () => ACTIONS.map(([command, icon, en, fr]) => {
      const it = new vscode.TreeItem(isFr() ? fr : en);
      it.iconPath = new vscode.ThemeIcon(icon);
      it.command = { command, title: it.label };
      return it;
    }),
  };
  const changed = new vscode.EventEmitter();
  const pluginsTree = {
    onDidChangeTreeData: changed.event,
    getTreeItem: x => x,
    async getChildren(parent) {
      if (parent) return parent.children;
      const list = await host.enabledPlugins().catch(() => []);
      if (!list.length) {
        const it = new vscode.TreeItem(isFr() ? 'Aucun plugin activé' : 'No plugin enabled');
        it.iconPath = new vscode.ThemeIcon('extensions');
        it.command = { command: 'corral.open', title: '', arguments: ['plugins'] };
        return [it];
      }
      return list.map(p => {
        const it = new vscode.TreeItem(p.name, vscode.TreeItemCollapsibleState.Collapsed);
        it.description = p.version;
        it.tooltip = p.description;
        it.iconPath = new vscode.ThemeIcon('extensions');
        it.children = p.commands.map(c => {
          const ci = new vscode.TreeItem(c.title || c.id);
          ci.tooltip = c.description || '';
          ci.iconPath = new vscode.ThemeIcon((c.args || []).some(a => a.required) ? 'edit' : 'play');
          ci.command = { command: 'corral.pluginRun', title: ci.label, arguments: [p.id, c.id] };
          return ci;
        });
        return it;
      });
    },
  };
  let timer;
  const sub = host.onDidChange(() => { clearTimeout(timer); timer = setTimeout(() => changed.fire(), 400); });
  return vscode.Disposable.from(
    vscode.window.registerTreeDataProvider('corral.actions', actions),
    vscode.window.registerTreeDataProvider('corral.plugins', pluginsTree),
    vscode.commands.registerCommand('corral.pluginsRefresh', () => changed.fire()),
    vscode.commands.registerCommand('corral.pluginRun', (id, command) => host.runPlugin(String(id), String(command))),
    sub, changed, { dispose: () => clearTimeout(timer) },
  );
}

module.exports = { createSidebar };
