'use strict';
/**
 * The terminals open in VS Code, for the plugins that declare the permission `terminals`: which ones there are, what
 * they wrote, and typing in them. Nothing is recorded unless such a plugin is enabled.
 *
 *  - What a terminal writes comes from the shell integration of VS Code: each command typed from then on, with its
 *    output and its exit code. VS Code gives nothing of what was there before, nor of a shell without integration (cmd.exe):
 *    `screen` then copies what the terminal shows.
 *  - From a phone, reading and typing need an agreement given at the computer, once per phone: whoever types in a
 *    terminal does everything the person at the computer can do. Removing the phone, or `forget`, withdraws it.
 *  - Everything stays in memory: the last 200 000 characters of each terminal.
 */
const MAX = 200000, WAIT = 120, ASK_MS = 2 * 60000;
const GRANTS = 'corral:terminals:phones';
const KEYS = { 'ctrl-c': '\x03', 'ctrl-d': '\x04', 'ctrl-z': '\x1a', escape: '\x1b', tab: '\t', enter: '\r', up: '\x1b[A', down: '\x1b[B', right: '\x1b[C', left: '\x1b[D' };

/** What was written, as text: no colours, a line drawn again (a progress bar) in its last state, one line for a full-screen program. */
function plain(raw, note = '[full screen]') {
  let text = raw
    .replace(/\x1b\[\?(?:1049|47|1047)h[\s\S]*?(?:\x1b\[\?(?:1049|47|1047)l|$)/g, '\n' + note + '\n')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|$)/g, '')
    .replace(/\x1b\[\d+(?:;1)?H/g, '\n')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\x1b[()][A-Za-z0-9]/g, '').replace(/\x1b(?:\[[0-?]*)?$/, '').replace(/\x1b./g, '')
    .replace(/\r+\n/g, '\n').replace(/[^\n]*\r(?=[^\n])/g, '');
  // a character taken back, one after the other
  for (let before = ''; before !== text;) { before = text; text = text.replace(/[^\n\x08]\x08/g, ''); }
  return text.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').replace(/\n{4,}/g, '\n\n\n');
}

/** deps: { vscode (core/ui.cjs: remote(), atComputer()), state (Memento), t } */
function createTerminals({ vscode, state, t, wait = WAIT }) {
  const known = new Map(), watchers = new Map();
  let next = 0, on = false, subscriptions = [], asking = new Map();

  const recordOf = terminal => {
    for (const r of known.values()) if (r.terminal === terminal) return r;
    const r = { id: 't' + (++next), terminal, raw: '', running: '', exit: null };
    known.set(r.id, r);
    return r;
  };
  const open = () => { const live = [...(vscode.window.terminals || [])]; for (const x of live) recordOf(x); for (const r of [...known.values()]) if (!live.includes(r.terminal)) known.delete(r.id); return live.map(recordOf); };
  const find = id => { const r = open().find(x => x.id === id); if (!r) throw Error(t('This terminal is closed.', 'Ce terminal est fermé.')); return r; };
  // the terminal of Corral itself on a phone keeps its own text (standalone/vscode.cjs)
  const textOf = r => plain(typeof r.terminal.text === 'string' ? r.terminal.text : r.raw, t('[full-screen program: use Screen]', '[programme plein écran : utilisez Écran]'));
  const describe = r => {
    const s = r.terminal.shellIntegration, cwd = s?.cwd?.fsPath || r.terminal.creationOptions?.cwd?.fsPath || (typeof r.terminal.creationOptions?.cwd === 'string' ? r.terminal.creationOptions.cwd : '');
    return { id: r.id, name: r.terminal.name, cwd, active: vscode.window.activeTerminal === r.terminal, running: r.running, exit: r.terminal.exitStatus ? r.terminal.exitStatus.code ?? 0 : r.exit, follows: typeof r.terminal.text === 'string' || !!s || !!r.raw };
  };
  const list = () => open().map(describe);

  // ---- those who look: only what changed is sent, a few times a second at most -----------------------------------------
  let timer = null;
  const later = () => { if (watchers.size && !timer) { timer = setTimeout(() => { timer = null; flush(); }, wait); timer.unref?.(); } };
  // a view that is closed throws, or never answers: it is forgotten
  const tell = async (view, message) => { try { await view.postMessage(message); } catch { watchers.delete(view); } };
  function flush() {
    const items = list(), key = JSON.stringify(items);
    for (const [view, w] of watchers) {
      if (w.key !== key) { w.key = key; void tell(view, { type: 'plugin:terminals', id: w.plugin, items }); }
      const r = known.get(w.terminal);
      if (!r) continue;
      const text = textOf(r);
      if (text === w.text) continue;
      const more = w.text !== null && text.startsWith(w.text) ? { add: text.slice(w.text.length) } : { text };
      w.text = text;
      void tell(view, { type: 'plugin:terminal', id: w.plugin, terminal: r.id, ...more });
    }
  }
  /** `view` follows a terminal (empty: the list only); null: it no longer looks. */
  function watch(view, plugin, terminal) {
    if (terminal === null) { watchers.delete(view); return; }
    watchers.set(view, { plugin, terminal: String(terminal || ''), text: null, key: '' });
    flush();
  }

  // ---- recording, while a plugin that may is enabled ---------------------------------------------------------------------
  function record(wanted) {
    if (wanted === on) return;
    on = wanted;
    for (const s of subscriptions) s?.dispose?.();
    subscriptions = [];
    if (!on) { known.clear(); watchers.clear(); return; }
    const w = vscode.window, listen = (name, fn) => { if (typeof w[name] === 'function') subscriptions.push(w[name](fn)); };
    listen('onDidOpenTerminal', later); listen('onDidCloseTerminal', later); listen('onDidChangeActiveTerminal', later); listen('onDidChangeTerminalShellIntegration', later);
    listen('onDidWriteTerminal', later); // Corral on a phone (standalone/vscode.cjs)
    listen('onDidStartTerminalShellExecution', async e => {
      const r = recordOf(e.terminal), command = String(e.execution.commandLine?.value || '').trim();
      const write = x => { r.raw = (r.raw + x).slice(-MAX); later(); };
      r.running = command || '…'; r.exit = null; r.run = e.execution;
      write((r.raw && !r.raw.endsWith('\n') ? '\n' : '') + '❯ ' + command.replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '') + '\n');
      try { for await (const x of e.execution.read()) { if (!on) return; write(x); } } catch { /* the terminal is gone */ }
    });
    listen('onDidEndTerminalShellExecution', e => { const r = recordOf(e.terminal); if (r.run && r.run !== e.execution) return; r.running = ''; r.exit = e.exitCode ?? null; later(); });
  }

  // ---- who may: a phone needs the agreement of the computer --------------------------------------------------------------
  const phones = () => state.get(GRANTS, []);
  async function allowed(plugin) {
    if (!on) throw Error(t('No enabled plugin may use the terminals.', 'Aucun plugin activé ne peut utiliser les terminaux.'));
    const phone = vscode.remote?.();
    if (!phone || vscode.standalone || phones().includes(phone.device)) return;
    const yes = t('Allow', 'Autoriser');
    if (!asking.has(phone.device)) {
      phone.tell?.({ type: 'toast', tone: 'info', text: t('Answer in VS Code, on the computer.', 'Répondez dans VS Code, sur l’ordinateur.') });
      const answer = Promise.resolve(vscode.atComputer(() => vscode.window.showWarningMessage(plugin + ' · ' + t('Allow this phone to read the terminals of VS Code and to type in them?', 'Autoriser ce téléphone à lire les terminaux de VS Code et à y taper ?'),
        { modal: true, detail: t('It will be able to run any command on this computer, as you. Asked once for this phone; to withdraw it: the button Phones of this plugin, or remove the phone.', 'Il pourra lancer n’importe quelle commande sur cet ordinateur, comme vous. Demandé une fois pour ce téléphone ; pour le retirer : le bouton Téléphones de ce plugin, ou retirez le téléphone.') }, yes)))
        .then(async x => { if (x === yes) await state.update(GRANTS, [...new Set([...phones(), phone.device])]); return x === yes; })
        .finally(() => asking.delete(phone.device));
      asking.set(phone.device, answer);
    }
    let late;
    const ok = await Promise.race([asking.get(phone.device), new Promise(r => { late = setTimeout(() => r(null), ASK_MS); late.unref?.(); })]);
    clearTimeout(late);
    if (!ok) throw Error(ok === null ? t('No answer on the computer yet: answer there, then open this again.', 'Pas encore de réponse sur l’ordinateur : répondez-y, puis rouvrez cette vue.') : t('Refused on the computer.', 'Refusé sur l’ordinateur.'));
  }
  async function forget() {
    if (vscode.remote?.()) throw Error(t('This is done on the computer.', 'Ceci se fait sur l’ordinateur.'));
    const n = phones().length;
    await state.update(GRANTS, []);
    for (const view of [...watchers.keys()]) if (view.remote) watchers.delete(view);
    return n;
  }

  /** What the terminal shows now, whatever wrote it: VS Code only gives it through the clipboard, put back after. */
  async function screen(id) {
    const r = find(id);
    if (typeof r.terminal.text === 'string') return textOf(r);
    return vscode.atComputer(async () => {
      const board = vscode.env.clipboard, before = await board.readText(), run = c => vscode.commands.executeCommand('workbench.action.terminal.' + c);
      r.terminal.show(false);
      // the commands act on the active terminal: never on another one
      for (let i = 0; i < 20 && vscode.window.activeTerminal !== r.terminal; i++) await new Promise(ok => setTimeout(ok, 50));
      if (vscode.window.activeTerminal !== r.terminal) throw Error(t('VS Code did not show this terminal.', 'VS Code n’a pas affiché ce terminal.'));
      let text;
      try { await run('selectAll'); await run('copySelection'); text = await board.readText(); } finally { await run('clearSelection').then(undefined, () => undefined); await board.writeText(before); }
      r.raw = text.replace(/[ \t]+$/gm, '').trimEnd().slice(-MAX) + '\n'; later();
      return textOf(r);
    });
  }

  return {
    record, watch, allowed, list, screen, forget, phones: () => phones().length,
    text: id => textOf(find(id)),
    type: (id, text, enter = true) => { find(id).terminal.sendText(String(text).slice(0, 8000), enter !== false); return true; },
    key: (id, key) => { if (!Object.hasOwn(KEYS, key)) throw Error('key: ' + Object.keys(KEYS).join(', ')); find(id).terminal.sendText(KEYS[key], false); return true; },
    create: ({ name, cwd } = {}) => { const x = vscode.window.createTerminal({ ...(name ? { name: String(name).slice(0, 60) } : {}), ...(cwd ? { cwd } : {}) }); if (!vscode.standalone) x.show(true); return recordOf(x).id; },
    show: id => { find(id).terminal.show(); return true; },
    close: id => { find(id).terminal.dispose(); return true; },
    dispose: () => { clearTimeout(timer); record(false); },
  };
}

module.exports = { createTerminals, plain, KEYS };
