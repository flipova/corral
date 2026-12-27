'use strict';
/* The files of the workspace and the programs Corral runs, on the phone: what the explorer and the terminals of VS Code
 * are on the computer. The answers come from core/mobile.cjs (files) and standalone/vscode.cjs (terminals). */
window.corralTools = ({ T, ic, h, btn, dialog, ask, link, dirOf, isLocal }) => {
  // ---- files ------------------------------------------------------------------------------------------------------------
  let at = '', open = null;
  function explore(path) {
    if (open) { void open(path || at); return; }
    void dialog(T('Files', 'Fichiers'), done => {
      const where = h('code', { class: 'ask-path' }), list = h('div', { class: 'ask-list files' });
      const act = async m => { await fileOp(m); await go(at); };
      const more = async e => {
        const i = await ask('pick', { title: e.name, items: [{ label: T('Rename', 'Renommer') }, { label: T('Put in the trash', 'Mettre à la corbeille'), description: T('.corral-trash, in the workspace', '.corral-trash, dans l’espace de travail') }] });
        if (i?.[0] === 0) { const name = await ask('input', { title: e.name, prompt: T('New name', 'Nouveau nom'), value: e.name }); if (name?.trim() && name !== e.name && !/[\\/]/.test(name)) await act({ type: 'mobile:file:rename', path: e.path, to: e.path.slice(0, -e.name.length) + name.trim() }); }
        if (i?.[0] === 1 && await ask('message', { text: T('Put in the trash: ', 'Mettre à la corbeille : ') + e.name + ' ?', buttons: [T('Put in the trash', 'Mettre à la corbeille')] }) === 0) await act({ type: 'mobile:file:trash', path: e.path });
      };
      const go = async path => {
        const d = await dirOf(path, true); at = d.path; where.textContent = d.path;
        list.replaceChildren(...[d.error ? h('p', { class: 'muted' }, d.error) : null, d.up ? h('button', { type: 'button', class: 'ask-item', onclick: () => go(d.up) }, ic('up'), h('span', { class: 'ask-main' }, '..')) : null,
          ...d.entries.map(e => h('div', { class: 'file-row' }, h('button', { type: 'button', class: 'ask-item', onclick: () => (e.dir ? go(e.path) : fileOp({ type: 'mobile:file:open', path: e.path })) }, ic(e.dir ? 'folder' : 'docs'), h('span', { class: 'ask-main' }, e.name)), btn('', () => more(e), { icon: 'dots', kind: 'quiet', title: T('More', 'Plus') })))].filter(Boolean));
        list.scrollTop = 0;
      };
      const make = async dir => { const name = await ask('input', { title: dir ? T('New folder', 'Nouveau dossier') : T('New file', 'Nouveau fichier'), prompt: at }); if (name?.trim() && !/[\\/]/.test(name)) { const path = at + (at.includes('\\') ? '\\' : '/') + name.trim(); await act({ type: 'mobile:file:new', path, dir }); if (!dir) void fileOp({ type: 'mobile:file:open', path }); } };
      open = go; void go(path || at);
      return { body: h('div', { class: 'panel-b stack sm' }, where, list), foot: [btn(T('Folder', 'Dossier'), () => make(true), { icon: 'plus' }), btn(T('File', 'Fichier'), () => make(false), { icon: 'plus' }), isLocal ? btn(T('Terminal', 'Terminal'), () => link.send({ type: 'mobile:term:new', cwd: at }), { icon: 'terminal' }) : null].filter(Boolean) };
    }, { cls: 'wide full' }).then(() => { open = null; });
  }
  const fileOp = m => dirOf(null, false, m);

  // ---- terminals -----------------------------------------------------------------------------------------------------------
  // colours and cursor moves are left out; a line rewritten (\r) keeps its last state
  const plain = s => s.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b[[(][0-?]*[ -/]*[@-~]/g, '').replace(/\x1b./g, '').replace(/\r\n/g, '\n').replace(/[^\n]*\r(?=[^\n])/g, '').replace(/[^\n]\x08/g, '').replace(/[\x00-\x08\x0b-\x1f]/g, '');
  let list = [], current = '', raw = '', view = null;
  const paint = () => { if (!view) return; const stay = view.out.scrollTop + view.out.clientHeight >= view.out.scrollHeight - 40; view.out.textContent = plain(raw); if (stay) view.out.scrollTop = view.out.scrollHeight; };
  const tabs = () => view?.tabs.replaceChildren(...list.map(t => h('button', { type: 'button', class: t.id === current ? 'on' : '', onclick: () => pick(t.id) }, t.name + (t.on ? '' : ' ✓'))));
  const pick = id => { current = id; raw = ''; tabs(); paint(); void link.send({ type: 'mobile:term:open', id }); };
  function terminals() {
    if (view) return;
    void dialog(T('Terminals', 'Terminaux'), () => {
      const out = h('pre', { class: 'term-out' }), bar = h('div', { class: 'tabs' });
      const line = h('input', { class: 'input mono', placeholder: T('Type, then Enter', 'Tapez, puis Entrée'), autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'send', onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); void link.send({ type: 'mobile:term:in', id: current, text: line.value }); line.value = ''; } } });
      view = { out, tabs: bar };
      return { body: h('div', { class: 'panel-b stack sm' }, bar, out, line), foot: [btn(T('New', 'Nouveau'), () => link.send({ type: 'mobile:term:new' }), { icon: 'plus' }), btn('Ctrl+C', () => link.send({ type: 'mobile:term:stop', id: current })), btn(T('Close', 'Fermer'), () => link.send({ type: 'mobile:term:close', id: current }), { icon: 'x' })], focus: line };
    }, { cls: 'wide full' }).then(() => { view = null; });
    void link.send({ type: 'mobile:term:list' });
  }
  function receive(m) {
    if (m.type === 'mobile:terms') { list = m.list; if (m.open) { terminals(); pick(m.open); } else if (!list.some(t => t.id === current)) { if (list.length) pick(list.at(-1).id); else { current = ''; raw = ''; paint(); } } tabs(); }
    if (m.type === 'mobile:term') {
      const it = list.find(t => t.id === m.id); if (it && m.end !== undefined) it.on = false;
      if (m.id === current) { if (m.all !== undefined) raw = m.all; if (m.data) raw = (raw + m.data).slice(-200000); if (m.end !== undefined) raw += '\n[' + T('ended', 'terminé') + (m.end ? ' · ' + m.end : '') + ']\n'; paint(); }
      if (m.end !== undefined) tabs();
    }
  }
  return { explore, terminals, receive };
};
