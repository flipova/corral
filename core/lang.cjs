'use strict';
/**
 * The language of the interface of Corral: the setting corral.language (en, fr), or the language of VS Code
 * (auto, the default). Every screen, message and notification of Corral reads it from here.
 */
const LANGS = ['en', 'fr'];
function uiLang() {
  let vscode = null;
  try { vscode = require('vscode'); } catch { return 'en'; }
  const set = vscode.workspace.getConfiguration('corral').get('language') || 'auto';
  if (LANGS.includes(set)) return set;
  return String(vscode.env.language || '').startsWith('fr') ? 'fr' : 'en';
}
const isFr = () => uiLang() === 'fr';
module.exports = { uiLang, isFr, LANGS };
