'use strict';
/*
 * The Corral panel: navigation, header, quick search, toasts, floating menus and dialogs (one shared kit), the fleet
 * screens (home, repositories, conformity, environment, vault, terminal, commands, scripts, history), and the
 * repository screens of repo.js. State comes from the extension; every action is a message.
 */
(() => {
  const api = acquireVsCodeApi();
  const { t, lang } = corralI18n;
  const T = (en, fr) => (lang === 'fr' ? fr : en);
  const ic = corralIcons.icon;
  const root = document.getElementById('shell');

  // ---- kit -----------------------------------------------------------------------------------------------------------------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'style') el.style.cssText = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    return el;
  }
  const post = (type, extra = {}) => api.postMessage({ type, ...extra });
  /** A button. `kind`: primary | quiet | danger. Without a label it is an icon button and `title` names it. */
  function btn(label, onclick, { icon, kind = '', small, title, disabled, busy, badge } = {}) {
    const cls = ['btn', kind, small && 'sm', !label && 'icon', label && icon === 'refresh' && 'refresh'].filter(Boolean).join(' ');
    return h('button', { class: cls, type: 'button', onclick, title: title || undefined, 'aria-label': title || label, disabled: disabled || busy }, busy ? h('span', { class: 'spin' }) : icon ? ic(icon) : null, label ? h('span', null, label) : null, badge ? pluginBadge(badge) : null);
  }
  /** What comes from a plugin says so: a small badge with the name of the plugin, on buttons, menu items, rows and views. */
  function pluginBadge(name) { return h('span', { class: 'plugin-badge', title: T('From the plugin ', 'Du plugin ') + name }, ic('layers'), h('span', null, name)); }
  const state = (text, tone = '') => h('span', { class: 'state ' + tone }, text);
  const tag = (text, cls = '') => h('span', { class: 'tag ' + cls }, text);
  function panel({ title, sub, actions, cls = '' } = {}, ...body) {
    return h('section', { class: 'panel ' + cls },
      title || (actions && actions.length) ? h('div', { class: 'panel-h' }, title ? h('h3', null, title) : null, sub ? h('p', null, sub) : null, h('span', { class: 'grow' }), ...(actions || [])) : null,
      ...body);
  }
  const rows = (...kids) => h('div', { class: 'rows' }, ...kids);
  function row({ icon, title, onTitle, sub, actions, cls = '', onclick, mono } = {}) {
    const subs = [].concat(sub || []).filter(Boolean);
    return h('div', { class: 'r ' + cls + (onclick ? ' click' : ''), onclick },
      icon ? h('span', { class: 'r-ic' }, typeof icon === 'string' ? ic(icon) : icon) : null,
      h('div', { class: 'r-main' }, onTitle ? h('button', { class: 'link strong' + (mono ? ' mono' : ''), onclick: e => { e.stopPropagation(); onTitle(); } }, title) : h('span', { class: 'strong' + (mono ? ' mono' : '') }, title), subs.length ? h('div', { class: 'r-sub' }, ...subs) : null),
      actions && actions.filter(Boolean).length ? h('div', { class: 'r-act', onclick: e => e.stopPropagation() }, ...actions) : null);
  }
  const empty = (icon, title, text, ...actions) => h('div', { class: 'empty' }, ic(icon), h('h3', null, title), text ? h('p', null, text) : null, actions.filter(Boolean).length ? h('div', { class: 'row', style: 'justify-content:center' }, ...actions) : null);
  const note = (text, tone = '', ...actions) => h('div', { class: 'note ' + tone }, ic(tone ? 'warn' : 'info'), h('span', null, text), ...actions);
  function tabs(items, current, onchange) {
    return h('div', { class: 'tabs', role: 'tablist' }, ...items.map(it => h('button', { class: it.id === current ? 'on' : '', role: 'tab', 'aria-selected': String(it.id === current), onclick: () => onchange(it.id) }, it.label, it.count !== undefined && it.count !== null ? h('b', null, it.count) : null)));
  }
  function segmented(items, current, onchange) {
    return h('div', { class: 'segmented', role: 'tablist' }, ...items.map(it => h('button', { class: it.id === current ? 'on' : '', role: 'tab', 'aria-selected': String(it.id === current), onclick: () => onchange(it.id) }, it.label, it.count !== undefined ? h('b', null, it.count) : null)));
  }
  /** A link to where a key is obtained (data/where-to-get.json), opened in the browser by VS Code. */
  const getLink = (get, label) => (get?.url ? h('button', { class: 'link get-link', type: 'button', title: get.url + (get.text ? '\n' + get.text : ''), onclick: e => { e.preventDefault(); e.stopPropagation(); post('open:url', { url: get.url }); } }, ic('external'), h('span', null, label || T('Where to get it', 'Où l’obtenir'))) : get?.text ? h('span', { class: 'faint small' }, get.text) : null);
  const field = (label, control, hint) => h('label', { class: 'field' }, h('span', null, label), control, hint ? h('small', { class: 'faint' }, hint) : null);
  function ago(iso) {
    const d = new Date(iso);
    if (Number.isNaN(+d)) return '';
    const s = Math.max(0, (Date.now() - d) / 1000);
    const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
    if (s < 60) return rtf.format(-Math.round(s), 'second');
    if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
    if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
    if (s < 86400 * 30) return rtf.format(-Math.round(s / 86400), 'day');
    return d.toLocaleDateString(lang);
  }

  // ---- floating layers: one at a time, opaque, kept inside the window ------------------------------------------------
  let floating = null;
  function closeFloating() { floating?.el.remove(); floating = null; }
  function place(el, anchor, gap = 4) {
    const r = anchor.getBoundingClientRect();
    el.style.visibility = 'hidden'; el.style.left = '0px'; el.style.top = '0px';
    document.body.append(el);
    const vw = innerWidth, vh = innerHeight;
    el.style.maxHeight = Math.min(vh - 16, 520) + 'px';
    const w = el.offsetWidth, hgt = el.offsetHeight;
    const left = Math.max(8, Math.min(r.right - w, vw - w - 8));
    let top = r.bottom + gap;
    if (top + hgt > vh - 8) top = r.top - hgt - gap >= 8 ? r.top - hgt - gap : Math.max(8, vh - hgt - 8);
    el.style.left = left + 'px'; el.style.top = top + 'px'; el.style.visibility = '';
  }
  /** Opens a menu next to `anchor`. items: [label, icon, fn, kind?, disabled?] or 'sep' (falsy items are skipped). */
  function openMenu(anchor, items) {
    if (floating?.anchor === anchor) return closeFloating();
    closeFloating();
    const el = h('div', { class: 'floating menu', role: 'menu' });
    const list = items.filter(Boolean).filter((it, i, all) => it !== 'sep' || (i > 0 && all[i - 1] !== 'sep' && i < all.length - 1));
    for (const it of list) {
      if (it === 'sep') { el.append(h('hr')); continue; }
      const [label, icon, fn, kind, disabled, badge, hint] = it;
      el.append(h('button', { role: 'menuitem', class: kind || '', disabled, title: hint || undefined, onclick: e => { e.stopPropagation(); closeFloating(); fn(); } }, ic(icon || 'dot'), h('span', null, label), badge ? pluginBadge(badge) : null));
    }
    place(el, anchor);
    floating = { el, anchor };
    el.querySelector('button:not(:disabled)')?.focus();
    el.addEventListener('keydown', e => {
      const all = [...el.querySelectorAll('button:not(:disabled)')];
      const i = all.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); all[(i + 1) % all.length]?.focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); all[(i - 1 + all.length) % all.length]?.focus(); }
      if (e.key === 'Escape') { closeFloating(); anchor.focus(); }
    });
  }
  const menuBtn = (items, { title = t('act.more'), icon = 'dots', small = true, label } = {}) => {
    const b = btn(label || '', e => { e.stopPropagation(); openMenu(b, items); }, { icon, kind: label ? '' : 'quiet', small, title });
    b.setAttribute('aria-haspopup', 'menu');
    return b;
  };
  document.addEventListener('pointerdown', e => { if (floating && !floating.el.contains(e.target) && !floating.anchor?.contains?.(e.target)) closeFloating(); }, true);
  window.addEventListener('resize', closeFloating);
  document.addEventListener('scroll', e => { if (floating && !floating.el.contains(e.target)) closeFloating(); }, true);

  /**
   * A form in a dialog (webviews have no prompt()). fields: [{ id, label, value, placeholder, hint, type: text|textarea|select,
   * options, required, pattern, patternHint, mono }]. Resolves with the values, or null when cancelled.
   */
  /**
   * A choice among many, with a search and levels: options [{ value, label, path: ['level 1', 'level 2'], hint }], grouped
   * by their path (a repository, then an environment, then the keys). An option with an empty value stands for "none".
   * Returns { el, input }: input holds the value chosen, for the form.
   */
  function picker(f) {
    const input = h('input', { type: 'hidden', value: f.value ?? '' });
    const opts = (f.options || []).map(o => (typeof o === 'object' ? o : { value: o, label: o }));
    const labelOf = v => { const o = opts.find(x => String(x.value) === String(v)); return o ? [...(o.path || []), o.label].join(' · ') : ''; };
    const none = opts.find(o => o.value === '');
    const shown = h('span', { class: 'grow ellipsis' }, labelOf(input.value) || f.placeholder || none?.label || T('Choose', 'Choisir'));
    const list = h('div', { class: 'picker-list', role: 'listbox' });
    const search = h('input', { class: 'input picker-search', placeholder: T('Search a repository, an environment or a key', 'Chercher un dépôt, un environnement ou une clé'), autocomplete: 'off', spellcheck: 'false' });
    const closed = new Set();
    const box = h('div', { class: 'picker-pop', hidden: true }, search, list);
    const choose = v => { input.value = v; shown.textContent = labelOf(v) || none?.label || T('Choose', 'Choisir'); box.hidden = true; input.dispatchEvent(new Event('change')); };
    const draw = () => {
      const q = search.value.trim().toLowerCase();
      const hit = o => !q || [...(o.path || []), o.label, o.hint || ''].join(' ').toLowerCase().includes(q);
      const items = opts.filter(o => o.value !== '' && hit(o));
      const tree = new Map();
      for (const o of items) { const [a = '', b = ''] = o.path || []; if (!tree.has(a)) tree.set(a, new Map()); const m = tree.get(a); if (!m.has(b)) m.set(b, []); m.get(b).push(o); }
      const item = o => h('button', { class: 'picker-item' + (String(o.value) === input.value ? ' on' : ''), type: 'button', role: 'option', onclick: () => choose(String(o.value)) }, h('code', null, o.label), o.hint ? h('span', { class: 'faint small' }, o.hint) : null);
      const group = (key, title, count, children, depth) => {
        const open = q || !closed.has(key);
        return h('div', { class: 'picker-group d' + depth }, h('button', { class: 'picker-head', type: 'button', onclick: () => { closed.has(key) ? closed.delete(key) : closed.add(key); draw(); } }, ic(open ? 'chevronDown' : 'chevron'), h('span', { class: 'grow' }, title), h('span', { class: 'count' }, String(count))), open ? children() : null);
      };
      list.replaceChildren(...(none ? [h('button', { class: 'picker-item none' + (input.value === '' ? ' on' : ''), type: 'button', onclick: () => choose('') }, none.label)] : []),
        ...[...tree.entries()].map(([a, envs]) => a ? group(a, a, [...envs.values()].reduce((n, l) => n + l.length, 0), () => h('div', null, ...[...envs.entries()].map(([b, l]) => (b ? group(a + '|' + b, b, l.length, () => h('div', null, ...l.map(item)), 1) : h('div', null, ...l.map(item))))), 0) : h('div', null, ...[...envs.values()].flat().map(item))),
        ...(items.length ? [] : [h('p', { class: 'faint small', style: 'margin:6px 8px' }, T('Nothing matches', 'Rien ne correspond'))]));
    };
    search.addEventListener('input', draw);
    search.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); const first = list.querySelector('.picker-item:not(.none)'); if (first) first.click(); } });
    const btnEl = h('button', { class: 'input picker-btn', type: 'button', onclick: () => { box.hidden = !box.hidden; if (!box.hidden) { draw(); search.focus(); } } }, shown, ic('chevronDown'));
    return { el: h('div', { class: 'picker' }, btnEl, box, input), input };
  }

  /** Several choices side by side: its value is the list of those ticked, separated by commas. */
  function checks(options, value = '') {
    const on = new Set(String(value).split(',').filter(Boolean));
    const el = h('div', { class: 'checks' }, ...options.map(o => { const v = o.value ?? o; return h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: on.has(v), onchange: e => (e.target.checked ? on.add(v) : on.delete(v)) }), h('span', null, o.label ?? o)); }));
    Object.defineProperty(el, 'value', { get: () => options.map(o => o.value ?? o).filter(v => on.has(v)).join(',') });
    el.focus = () => el.querySelector('input')?.focus();
    return el;
  }

  function ask({ title, text, fields: defs = [], confirm = t('save'), danger = false, wide = false, check = null }) {
    return new Promise(resolve => {
      closeFloating();
      const controls = {};
      const error = h('p', { class: 'small', style: 'color:var(--bad);margin:0', role: 'alert' });
      const body = h('div', { class: 'panel-b stack sm' }, text ? (typeof text === 'string' ? h('p', { class: 'muted', style: 'margin:0' }, text) : text) : null);
      for (const f of defs) {
        let c;
        if (f.type === 'picker') { const pk = picker(f); c = pk.input; controls[f.id] = c; body.append(field(f.label, pk.el, f.hint)); continue; }
        if (f.type === 'select') c = h('select', { class: 'input' }, ...f.options.map(o => h('option', { value: o.value ?? o, selected: (o.value ?? o) === f.value }, o.label ?? o)));
        else if (f.type === 'checks') c = checks(f.options, f.value);
        else if (f.type === 'textarea') c = h('textarea', { class: 'input' + (f.mono ? ' mono' : ''), rows: f.rows || 5, placeholder: f.placeholder || '' });
        else c = h('input', { class: 'input' + (f.mono ? ' mono' : ''), type: f.type === 'password' ? 'password' : 'text', placeholder: f.placeholder || '', autocomplete: 'off', spellcheck: 'false' });
        if (f.value !== undefined && !['select', 'checks'].includes(f.type)) c.value = f.value;
        controls[f.id] = c;
        body.append(field(f.label, c, f.hint));
      }
      // a field may follow another one (a reference that follows the template chosen, for example)
      for (const f of defs) if (f.onchange) controls[f.id].addEventListener(f.type === 'select' ? 'change' : 'input', () => f.onchange(controls[f.id].value, controls));
      body.append(error); body.addEventListener('change', () => { error.textContent = ''; });
      let overlay;
      const done = v => { overlay.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
      const submit = () => {
        const values = Object.fromEntries(Object.entries(controls).map(([k, c]) => [k, c.value.trim()]));
        for (const f of defs) {
          if (f.required && !values[f.id]) { error.textContent = f.label + ' · ' + T('required', 'obligatoire'); controls[f.id].focus(); return; }
          if (f.pattern && values[f.id] && !f.pattern.test(values[f.id])) { error.textContent = f.patternHint || (f.label + ' · ' + T('invalid', 'invalide')); controls[f.id].focus(); return; }
        }
        const wrong = check?.(values);
        if (wrong) { error.textContent = wrong; error.scrollIntoView({ block: 'nearest' }); return; }
        done(values);
      };
      const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') { e.preventDefault(); submit(); } };
      document.addEventListener('keydown', onKey, true);
      const dialog = h('div', { class: 'floating dialog form' + (wide ? ' wide' : ''), role: 'dialog', 'aria-label': title },
        h('div', { class: 'panel-h' }, h('h3', null, title)), body,
        h('div', { class: 'panel-f' }, h('span', { class: 'grow' }), btn(t('cancel'), () => done(null)), btn(confirm, submit, { kind: danger ? 'danger' : 'primary' })));
      overlay = h('div', { class: 'overlay', onpointerdown: e => { if (e.target !== overlay) return; if (defs.length) dialog.querySelector('input, select, textarea')?.focus(); else done(null); } }, dialog); // a form is left with Cancel or Escape: a click beside it, coming back from a browser, loses nothing
      document.body.append(overlay);
      setTimeout(() => (Object.values(controls)[0] || dialog.querySelector('.btn.primary'))?.focus(), 20);
    });
  }

  const toastBox = h('div', { class: 'toasts', 'aria-live': 'polite' });
  function toast(text, tone = '') {
    const el = h('div', { class: 'floating toast ' + tone }, ic(tone === 'bad' ? 'warn' : tone === 'ok' ? 'check' : 'info'), h('span', null, text), btn('', () => el.remove(), { icon: 'x', kind: 'quiet', small: true, title: t('close') }));
    // the same message again takes the place of the first
    for (const old of toastBox.querySelectorAll('.toast')) if (old.children[1]?.textContent === String(text)) old.remove();
    toastBox.append(el);
    setTimeout(() => el.remove(), tone === 'bad' ? 9000 : 4500);
  }

  // ---- screens ----------------------------------------------------------------------------------------------------------
  const SCREENS = [
    { id: 'home', group: 'start', icon: 'home' },
    { id: 'watch', group: 'start', icon: 'eye' },
    { id: 'fleet', group: 'fleet', icon: 'fleet' },
    { id: 'conformity', group: 'fleet', icon: 'shield' },
    { id: 'env', group: 'config', icon: 'env' },
    { id: 'vault', group: 'config', icon: 'lock' },
    { id: 'style', group: 'config', icon: 'palette' },
    { id: 'files', group: 'config', icon: 'config', repo: true },
    { id: 'source', group: 'repo', icon: 'source', repo: true },
    { id: 'branches', group: 'repo', icon: 'branch', repo: true },
    { id: 'prs', group: 'repo', icon: 'pr', repo: true },
    { id: 'issues', group: 'repo', icon: 'issue', repo: true },
    { id: 'ci', group: 'repo', icon: 'ci', repo: true },
    { id: 'releases', group: 'repo', icon: 'tag', repo: true },
    { id: 'docs', group: 'repo', icon: 'docs', repo: true },
    { id: 'flows', group: 'repo', icon: 'flow', repo: true },
    { id: 'security', group: 'repo', icon: 'key', repo: true },
    { id: 'projects', group: 'repo', icon: 'tools', repo: true },
    { id: 'terminal', group: 'tools', icon: 'terminal' },
    { id: 'commands', group: 'tools', icon: 'command' },
    { id: 'scripts', group: 'tools', icon: 'script' },
    { id: 'history', group: 'tools', icon: 'history' },
    { id: 'assistant', group: 'tools', icon: 'sparkles' },
    { id: 'plugins', group: 'tools', icon: 'layers' },
    { id: 'outputs', group: 'tools', icon: 'download' },
    { id: 'settings', group: 'tools', icon: 'plug', repo: true },
    { id: 'mobile', group: 'tools', icon: 'link' },
  ];
  const GROUPS = ['start', 'fleet', 'config', 'repo', 'tools'];
  const LIBRARY = [{ id: 'morning', steps: ['fetch', 'pull', 'status'] }, { id: 'audit', steps: ['doctor'] }, { id: 'onboard', steps: ['bootstrap', 'doctor'] }];

  const saved = api.getState() || {};
  const S = {
    screen: saved.screen || 'home', pluginOpen: new Set(), pluginFolded: new Set(), fleet: null, env: null, envFilter: '', envSetOnly: false, busy: false,
    conformity: {}, openRepo: null, fleetFilter: 'all', fleetQuery: '', resolved: null, vaultScope: 'shared', vaultEnv: 'dev', revealed: {},
    termHistory: saved.termHistory || [], termAt: -1, commands: [], cmdQuery: '', scripts: {}, history: [], dock: !!saved.dock, running: false, palette: false, remote: null,
  };
  let repo = null;
  const keep = () => api.setState({ ...api.getState(), screen: S.screen, termHistory: S.termHistory.slice(-200), dock: S.dock, repo: repo?.persist?.() });

  const kit = { slotRun: (...a) => slotRun(...a), slotActions: (...a) => slotActions(...a), pluginBadge: (...a) => pluginBadge(...a), slotButtons: (...a) => slotButtons(...a), slotMenu: (...a) => slotMenu(...a), h, ic, t, T, lang, post, btn, state, tag, panel, rows, row, empty, note, tabs, segmented, field, openMenu, menuBtn, closeFloating, ask, toast, ago, render: () => render(), renderKeepFocus: () => renderKeepFocus(), go: id => go(id), keep: () => keep(), S, api, saved: saved.repo };
  repo = window.corralRepo ? window.corralRepo(kit) : null;

  const screenOf = id => SCREENS.find(s => s.id === id) || SCREENS[0];
  // simple mode: Git management of the open folders, without the screens that live on the files of a starter folder
  const SIMPLE_HIDDEN = new Set(['conformity', 'vault', 'style', 'files', 'docs', 'flows', 'outputs', 'audit', 'onboard']);
  const isSimple = () => S.fleet?.mode === 'simple' && !!S.fleet?.where?.simple;
  const shown = sc => !(S.fleet?.mode === 'simple' && SIMPLE_HIDDEN.has(sc.id));
  function go(id) {
    const sc = screenOf(id);
    S.screen = sc.id;
    closeFloating();
    keep();
    load(sc);
    render();
    document.querySelector('.shell-body')?.scrollTo(0, 0);
  }

  /** What a screen asks for when it shows (on navigation and when the panel opens on it). */
  function load(sc) {
    if (sc.id === 'env') post('env:state');
    if (sc.id === 'watch') readWatch();
    if (sc.id === 'mobile') { post('mobile:state'); post('sync:look'); }
    if (sc.id === 'history') post('guide:history');
    if (sc.id === 'scripts') post('script:list');
    if (sc.id === 'conformity') post('conform:get');
    if (sc.id === 'outputs') post('out:list');
    if (sc.id === 'plugins') post('plugin:list');
    if (sc.id === 'style') post('look:catalog');
    if (sc.id === 'plugins') post('plugin:repo');
    if (sc.id === 'assistant') post('ai:state');
    if (sc.repo) repo?.enter(sc.id);
  }

  function badge(id) {
    const f = S.fleet;
    if (id === 'fleet') return f ? f.repos.filter(r => r.enabled && !r.cloned).length : 0;
    if (id === 'conformity') return f ? Object.values(f.conformity || {}).filter(s => s.ok < s.total).length : 0;
    if (id === 'mobile') return syncWaits();
    return repo?.badge(id) || 0;
  }

  /**
   * The theme (auto follows VS Code) and the organization's style: CSS variables only, set through the CSSOM (the page
   * allows no inline style). Without a brand, Corral's own colors stay.
   */
  function applyLook(look) {
    const b = document.body;
    if (!look) return;
    if (look.theme === 'light' || look.theme === 'dark') b.dataset.theme = look.theme; else delete b.dataset.theme;
    const brand = look.brand;
    const set = (k, v) => (v ? b.style.setProperty(k, v) : b.style.removeProperty(k));
    set('--brand-light', brand?.light); set('--brand-dark', brand?.dark); set('--brand-on-light', brand?.onLight); set('--brand-on-dark', brand?.onDark);
    set('--brand-font', brand?.font); set('--brand-r', brand?.radius != null ? brand.radius + 'px' : '');
    b.classList.toggle('compact', brand?.density === 'compact');
    // a font file of the pack: declared once, from the data Corral read in the pack
    let face = document.getElementById('brand-font');
    if (brand?.fontFace && /^data:font\/[\w-]+;base64,[A-Za-z0-9+/=]+$/.test(brand.fontFace.data)) {
      if (!face) { face = document.createElement('style'); face.id = 'brand-font'; document.head.append(face); }
      const css = '@font-face{font-family:"' + String(brand.fontFace.family).replace(/["\\]/g, '') + '";src:url(' + brand.fontFace.data + ');font-display:swap}';
      if (face.textContent !== css) face.textContent = css;
    } else face?.remove();
  }
  const look = () => S.fleet?.appearance || { theme: 'auto', style: 'organization', brand: null };

  // on the phone's own Corral, the screen of the phone is the one of the synchronization
  const nameOf = id => (id === 'mobile' && window.corralPhone?.local ? T('Synchronization', 'Synchronisation') : t('nav.' + id));
  const syncWaits = () => (S.sync ? S.sync.repos.reduce((n, r) => n + (r.conflicts?.length || 0), 0) + (S.sync.files?.env?.length ? 1 : 0) + (S.sync.files?.vault ? 1 : 0) : 0);
  function rail() {
    const nav = h('nav', { class: 'rail', 'aria-label': 'Corral' });
    const brand = look().brand;
    nav.append(h('div', { class: 'brand' }, brand?.logo ? h('img', { class: 'brand-logo', src: brand.logo, alt: '' }) : ic('mark'), h('div', { class: 'brand-text' }, h('strong', null, 'Corral'), h('small', null, brand?.name || (S.fleet?.where ? (S.fleet.where.simple ? S.fleet.where.workspace : S.fleet.where.starter).split(/[\\/]/).pop() : 'Flipova')))));
    for (const g of GROUPS) {
      nav.append(h('div', { class: 'rail-group' }, t('group.' + g)));
      const list = SCREENS.filter(s => s.group === g && shown(s));
      if (!list.length) { nav.lastChild?.remove(); continue; }
      for (const sc of list) {
        const n = badge(sc.id);
        nav.append(h('button', { class: 'rail-item' + (S.screen === sc.id ? ' active' : '') + (sc.repo && !repo?.selected() ? ' muted' : ''), 'aria-current': S.screen === sc.id ? 'page' : undefined, title: t('desc.' + sc.id), onclick: () => go(sc.id) },
          ic(sc.icon), h('span', { class: 'label' }, nameOf(sc.id)), n ? h('span', { class: 'count' }, n) : null));
      }
    }
    if (window.corralPhone) nav.append(h('div', { class: 'rail-group' }, T('Files and programs', 'Fichiers et programmes')), h('button', { class: 'rail-item', onclick: () => window.corralPhone.files() }, ic('folder'), h('span', { class: 'label' }, T('Files', 'Fichiers'))), window.corralPhone.local ? h('button', { class: 'rail-item', onclick: () => window.corralPhone.terminals() }, ic('terminal'), h('span', { class: 'label' }, T('Terminals', 'Terminaux'))) : null);
    return nav;
  }

  function topbar() {
    const sc = screenOf(S.screen);
    const list = repo?.repositories() || [];
    const select = h('select', { class: 'repo-pick', 'aria-label': t('repo.pick'), onchange: e => repo?.select(e.target.value) },
      h('option', { value: '' }, list.length ? t('repo.choose') : t('repo.none')),
      ...list.filter(r => r.starter).map(r => h('option', { value: r.id, selected: r.id === repo.selected() }, T('Starter · ', 'Départ · ') + r.name)),
      ...list.filter(r => !r.starter).map(r => h('option', { value: r.id, selected: r.id === repo.selected() }, r.name)));
    return h('header', { class: 'bar' },
      h('div', { class: 'title' }, h('h1', null, nameOf(sc.id)), h('p', null, t('desc.' + sc.id))),
      h('div', { class: 'bar-actions' },
        sc.repo ? h('label', { class: 'repo-field', title: t('repo.pick') }, ic('source'), select) : null,
        btn('', () => openPalette(), { icon: 'search', kind: 'quiet', title: t('search') + ' (Ctrl+K)' }),
        menuBtn([
          ...[['auto', T('Theme: follow VS Code', 'Thème : suivre VS Code')], ['light', T('Theme: light', 'Thème : clair')], ['dark', T('Theme: dark', 'Thème : sombre')]].map(([id, label]) => [label, look().theme === id ? 'check' : 'sun', () => post('open:theme', { theme: id })]),
          [T('Style of the organization', 'Style de l’organisation') + (look().brand?.name ? ' (' + look().brand.name + ')' : ''), look().style === 'organization' ? 'check' : 'palette', () => post('open:style', { style: 'organization' })],
          [T('Style of Corral', 'Style de Corral'), look().style === 'corral' ? 'check' : 'palette', () => post('open:style', { style: 'corral' })],
          [T('Customize for the organization…', 'Personnaliser pour l’organisation…'), 'edit', () => go('style')],
          'sep',
          ...[['auto', T('Language: follow VS Code', 'Langue : suivre VS Code')], ['fr', 'Langue : Français'], ['en', 'Language: English']].map(([id, label]) => [label, (S.fleet?.languageSetting || 'auto') === id ? 'check' : 'globe', () => post('lang:set', { lang: id })]),
        ], { icon: 'palette', small: false, title: T('Appearance and language', 'Apparence et langue') }),
        menuBtn([[T('Open in its own window', 'Ouvrir dans une fenêtre à part'), 'external', () => post('open:detach')], [T('Bring back to the main window', 'Ramener dans la fenêtre principale'), 'window', () => post('open:attach')]], { icon: 'window', small: false, title: T('Window', 'Fenêtre') }),
        btn('', () => { S.dock = !S.dock; keep(); render(); if (S.dock) focusTerm(); }, { icon: 'terminal', kind: 'quiet' + (S.dock ? ' on' : ''), title: t('dock.toggle') }),
        btn('', () => { post('fleet:refresh'); repo?.refresh(); }, { icon: 'refresh', kind: 'quiet', title: t('refresh') })));
  }

  const f = () => S.fleet;
  const fullStart = () => panel({}, empty('folder', t('nostarter.title'), t('nostarter.text'), btn(t('nostarter.create'), () => post('starter:new'), { icon: 'plus', kind: 'primary' }), btn(t('nostarter.init'), () => post('starter:init'), { icon: 'clone' }), btn(t('nostarter.open'), () => post('open:folder'), { icon: 'folder' })));
  /** The choice of the start: the full mode (a starter folder and its files) or the simple mode (no file of Corral). */
  function modeChoice() {
    const card = (icon, title, text, points, label, onclick, primary) => h('div', { class: 'panel mode-card' }, h('div', { class: 'panel-b stack sm' }, h('div', { class: 'row' }, ic(icon), h('strong', null, title)), h('p', { class: 'muted', style: 'margin:0' }, text), h('ul', { class: 'mode-points' }, ...points.map(x => h('li', null, x))), h('div', null, btn(label, onclick, { kind: primary ? 'primary' : '', icon: icon }))));
    return h('div', { class: 'stack' },
      h('div', null, h('h2', { style: 'margin:0 0 4px' }, T('How do you want to use Corral?', 'Comment voulez-vous utiliser Corral ?')), h('p', { class: 'muted', style: 'margin:0' }, T('You can change it later in the settings (corral.mode) or from the home screen.', 'Vous pourrez changer plus tard dans les réglages (corral.mode) ou depuis l’accueil.'))),
      h('div', { class: 'mode-grid' },
        card('folder', T('Simple: Git of the open folders', 'Simple : Git des dossiers ouverts'), T('Corral manages the git repositories open in VS Code. Nothing is added to them: its few settings stay in VS Code.', 'Corral gère les dépôts git ouverts dans VS Code. Rien n’y est ajouté : ses quelques réglages restent dans VS Code.'),
          [T('changes, branches, pull requests, issues, pipelines, versions', 'modifications, branches, pull requests, tickets, pipelines, versions'), T('clone, fetch and pull on several repositories', 'cloner, fetch et pull sur plusieurs dépôts'), T('terminal, commands, history, assistant, plugins', 'terminal, commandes, historique, assistant, plugins')],
          T('Use the simple mode', 'Utiliser le mode simple'), () => post('mode:set', { mode: 'simple' }), true),
        card('fleet', T('Full: a fleet of repositories', 'Complet : une flotte de dépôts'), T('A starter folder describes the fleet: repos.txt, corral.env, the vault and the corral.*.json files, shared by the team in git.', 'Un dossier de départ décrit la flotte : repos.txt, corral.env, le coffre et les fichiers corral.*.json, partagés par l’équipe dans git.'),
          [T('everything of the simple mode', 'tout le mode simple'), T('conformity, vault, documents, style of the organization', 'conformité, coffre, documents, style de l’organisation'), T('generated pipelines, releases of the whole fleet', 'pipelines générés, versions de toute la flotte')],
          T('Use the full mode', 'Utiliser le mode complet'), () => post('mode:set', { mode: 'full' }))));
  }
  const noStarter = () => {
    // the first state of the fleet is not there yet: a quiet wait, not the choice of the mode (it would flash);
    // the mode already chosen comes with the page (body data-mode), so it never asks again
    const mode = S.fleet?.mode || document.body.dataset.mode || '';
    if (!S.fleet) return h('div', { class: 'empty' }, h('span', { class: 'spin' }));
    if (!mode) return modeChoice();
    if (mode === 'simple') return panel({}, empty('folder', T('No git repository open', 'Aucun dépôt git ouvert'), T('Open a git folder, or a folder that holds git repositories: Corral finds them, without adding any file.', 'Ouvrez un dossier git, ou un dossier qui contient des dépôts git : Corral les trouve, sans ajouter de fichier.'), btn(t('nostarter.open'), () => post('open:folder'), { icon: 'folder', kind: 'primary' }), btn(T('Use the full mode', 'Utiliser le mode complet'), () => post('mode:set', { mode: 'full' }))));
    return fullStart();
  };
  const modeSwitch = () => h('div', { class: 'row small faint' }, h('span', null, isSimple() ? T('Simple mode: no file of Corral in the repositories.', 'Mode simple : aucun fichier de Corral dans les dépôts.') : T('Full mode: fleet described by the starter folder.', 'Mode complet : flotte décrite par le dossier de départ.')), btn(isSimple() ? T('Switch to the full mode', 'Passer en mode complet') : T('Switch to the simple mode', 'Passer en mode simple'), () => post('mode:set', { mode: isSimple() ? 'full' : 'simple' }), { small: true, kind: 'quiet' }));
  const forgeIcon = fg => (fg?.kind === 'github' ? 'github' : 'server');
  kit.forgeIcon = forgeIcon;
  const forgeValue = fg => (!fg || fg.state === 'unknown' ? t('forge.unknown') : fg.state === 'connected' ? (fg.login || t('forge.connected')) : t('forge.' + fg.state));
  const stepLabel = st => t('guide.' + st.id + '.do');
  function runStep(st) {
    if (st.action.startsWith('open:')) return go(st.action.slice(5));
    if (st.action === 'conform:all') { go('conformity'); return post('conform:all'); }
    if (st.action === 'env:init') return go('env');
    if (st.action === 'vault:open') { go('vault'); if (S.fleet?.vault?.exists) post('vault:unlock'); return; }
    post(st.action);
  }

  function homeScreen() {
    const s = f();
    // no starter folder: the ways to get one, alone (every other step needs it)
    if (!s?.where) return s?.mode === 'full' ? h('div', { class: 'stack' }, noStarter(), modeSwitch()) : noStarter();
    if (isSimple()) return simpleHome(s);
    const steps = s?.guide || [];
    const next = steps.find(x => !x.done);
    const done = steps.filter(x => x.done).length;
    const enabled = (s?.repos || []).filter(r => r.enabled);
    const cloned = enabled.filter(r => r.cloned).length;
    const scores = Object.values(s?.conformity || {});
    const conform = scores.filter(x => x.ok === x.total).length;
    const head = h('div', { class: 'welcome' },
      h('div', { class: 'grow' }, h('h2', null, s?.where ? s.where.starter.split(/[\\/]/).pop() : t('home.hello')), h('p', null, next ? t('home.next') + ' : ' + t('guide.' + next.id) : t('home.allSet'))),
      next ? btn(stepLabel(next), () => runStep(next), { kind: 'primary' }) : null);
    const list = h('ol', { class: 'steps' }, ...steps.map((st, i) => h('li', { class: st.done ? 'done' : st === next ? 'current' : '' },
      h('span', { class: 'step-n' }, st.done ? ic('check') : String(i + 1)),
      h('div', { class: 'step-t' }, h('span', null, t('guide.' + st.id)), st.detail ? h('small', null, st.detail) : null),
      !st.done ? btn(stepLabel(st), () => runStep(st), { small: true }) : null)));
    const status = rows(
      row({ icon: 'folder', title: t('card.starter'), sub: [s?.where ? h('span', { class: 'mono ellipsis' }, s.where.starter) : state(t('env.none'), 'warn')], onclick: () => go('fleet') }),
      row({ icon: forgeIcon(s?.forge), title: t('card.forge') + (s?.forge?.label ? ' · ' + s.forge.label : ''), sub: [state(forgeValue(s?.forge), s?.forge?.state === 'connected' ? 'ok' : 'warn'), s?.forge?.host ? h('span', { class: 'mono' }, s.forge.host + (s.forge.org ? '/' + s.forge.org : '')) : null], onclick: () => post(s?.forge?.state === 'connected' ? 'forge:check' : 'forge:login') }),
      row({ icon: 'env', title: 'corral.env', sub: [state(!s?.hasEnv && !s?.env?.org ? t('env.none') : s.env?.org ? t('env.ok') : t('env.noOrg'), s?.env?.org ? 'ok' : 'warn')], onclick: () => go('env') }),
      row({ icon: s?.vault?.unlocked ? 'unlock' : 'lock', title: t('card.vault'), sub: [state(!s?.vault?.exists ? t('vault.none') : s.vault.unlocked ? t('vault.unlocked') : t('vault.locked'), s?.vault?.unlocked ? 'ok' : s?.vault?.exists ? 'off' : 'warn')], onclick: () => go('vault') }),
      row({ icon: 'clone', title: t('card.fleet'), sub: [h('span', { class: 'num' }, cloned + ' / ' + enabled.length), h('span', { class: 'mini-bar', style: 'width:90px' }, h('i', { style: 'width:' + (enabled.length ? Math.round(cloned / enabled.length * 100) : 0) + '%' }))], onclick: () => go('fleet') }),
      row({ icon: 'shield', title: t('card.conformity'), sub: [scores.length ? h('span', { class: 'num' }, conform + ' / ' + scores.length + ' ' + t('conf.score')) : h('span', null, T('Not checked yet', 'Pas encore vérifiée'))], onclick: () => go('conformity') }));
    const quick = rows(
      row({ icon: 'clone', title: t('fleet.cloneAll'), onclick: () => post('fleet:cloneAll') }),
      row({ icon: 'download', title: t('fleet.fetchAll'), onclick: () => post('fleet:fetch') }),
      row({ icon: 'shield', title: t('conf.checkAll'), onclick: () => { go('conformity'); post('conform:all'); } }),
      row({ icon: 'docs', title: t('nav.docs'), onclick: () => go('docs') }),
      row({ icon: 'terminal', title: t('nav.terminal'), onclick: () => go('terminal') }),
      ...slotActions('home').map(a => row({ icon: a.icon, title: a.label, sub: [pluginBadge(a.title)], onclick: a.run })));
    return h('div', { class: 'stack' }, head,
      h('div', { class: 'cols' },
        panel({ title: t('home.guide'), actions: [h('span', { class: 'muted small num' }, done + ' / ' + steps.length)] }, list),
        h('div', { class: 'stack' }, panel({ title: t('home.status') }, status), panel({ title: t('home.quick') }, quick))), modeSwitch());
  }
  function simpleHome(s) {
    const repos = s.repos || [];
    const changed = repos.filter(r => r.changes).length, behind = repos.filter(r => r.behind).length;
    return h('div', { class: 'stack' },
      h('div', { class: 'welcome' }, h('div', { class: 'grow' }, h('h2', null, s.where.workspace.split(/[\\/]/).pop()), h('p', null, repos.length + T(' git repositories open', ' dépôts git ouverts') + (changed ? ' · ' + changed + T(' with changes', ' avec des modifications') : '') + (behind ? ' · ' + behind + T(' behind', ' en retard') : ''))), btn(t('nav.fleet'), () => go('fleet'), { kind: 'primary', icon: 'fleet' })),
      h('div', { class: 'cols' },
        panel({ title: t('home.status') }, rows(
          row({ icon: forgeIcon(s.forge), title: t('card.forge') + (s.forge?.label ? ' · ' + s.forge.label : ''), sub: [state(forgeValue(s.forge), s.forge?.state === 'connected' ? 'ok' : 'warn'), s.env?.org ? h('span', { class: 'mono' }, s.env.org) : null], onclick: () => post(s.forge?.state === 'connected' ? 'forge:check' : 'forge:login') }),
          ...repos.slice(0, 8).map(r => row({ icon: 'folder', title: r.name, sub: [r.branch ? h('span', { class: 'mono' }, r.branch) : null, repoState(r)], onclick: () => repo?.openByName(r.name, 'source') })),
          s.where.outside?.length ? row({ icon: 'info', title: T('Left out', 'Laissés de côté'), sub: [h('span', { class: 'faint ellipsis' }, s.where.outside.map(x => x.split(/[\\/]/).pop()).join(', ') + T(': not in ', ' : pas dans ') + s.where.workspace)] }) : null)),
        panel({ title: t('home.quick') }, rows(
          row({ icon: 'download', title: t('fleet.fetchAll'), onclick: () => post('fleet:fetch') }),
          row({ icon: 'sync', title: t('fleet.pullAll'), onclick: () => post('fleet:pull') }),
          row({ icon: 'terminal', title: t('nav.terminal'), onclick: () => go('terminal') }),
          row({ icon: 'layers', title: t('nav.plugins'), onclick: () => go('plugins') }),
          ...slotActions('home').map(a => row({ icon: a.icon, title: a.label, sub: [pluginBadge(a.title)], onclick: a.run })))))
      , modeSwitch());
  }

  function repoState(r) {
    if (!r.enabled) return state(t('fleet.off'), 'off');
    if (!r.cloned) return state(r.folder ? t('fleet.folderOnly') : t('fleet.notCloned'), 'warn');
    if (r.error) return state(r.error.slice(0, 60), 'bad');
    if (r.conflict) return state(T('conflict', 'conflit'), 'bad');
    const parts = [];
    if (r.changes) parts.push(r.changes + ' ' + t('fleet.changes'));
    if (r.ahead) parts.push('↑' + r.ahead);
    if (r.behind) parts.push('↓' + r.behind);
    return parts.length ? state(parts.join('  '), r.behind ? 'warn' : 'info') : state(t('fleet.clean'), 'ok');
  }

  // the starter folder's own git state and operations (fetch, sync, publish, its changes in the Changes screen)
  function starterGitPanel() {
    if (S.starterGit === undefined) { S.starterGit = null; post('starter:git', { op: 'status' }); }
    const g = S.starterGit;
    const entry = (repo?.repositories() || []).find(r => r.starter);
    const state = !g ? T('Reading…', 'Lecture…') : g.error ? g.error : [g.branch || T('detached', 'détachée'), g.changed ? g.changed + T(' changed', ' modifié(s)') : T('clean', 'propre'), g.ahead ? g.ahead + T(' to publish', ' à publier') : '', g.behind ? g.behind + T(' behind', ' en retard') : '', g.conflict ? T('conflict', 'conflit') : ''].filter(Boolean).join(' · ');
    const run = op => post('starter:git', { op });
    return h('div', { class: 'panel' }, h('div', { class: 'panel-h' }, h('h3', null, T('Starter', 'Départ')), h('span', { class: 'muted' }, state), h('span', { class: 'grow' }),
      btn(T('Fetch', 'Fetch'), () => run('fetch'), { icon: 'download', small: true }),
      btn(T('Synchronize', 'Synchroniser'), () => run('sync'), { icon: 'sync', small: true, title: T('Pull the branch from origin (rebase), local changes kept', 'Récupère la branche depuis origin (rebase), modifications locales gardées') }),
      btn(T('Publish', 'Publier'), () => run('publish'), { icon: 'upload', small: true, disabled: !g || !g.ahead }),
      btn(T('Changes', 'Modifications'), () => { if (entry) { repo.select(entry.id); go('source'); } }, { icon: 'source', small: true, disabled: !entry, title: T('Commit the starter files in the Changes screen', 'Commiter les fichiers du départ dans l’écran Modifications') }),
      menuBtn([
        [T('Overwrite the local with origin', 'Écraser le local par origin'), 'download', () => run('overwriteLocal'), 'danger', !g || !!g.error, '', T('The local branch of the starter becomes origin’s; local commits and changes kept aside first', 'La branche locale du départ devient celle d’origin ; commits et modifications locaux mis de côté d’abord')],
        [T('Overwrite origin with the local', 'Écraser origin par le local'), 'upload', () => run('overwriteRemote'), 'danger', !g || !!g.error, '', T('Never on the default branch; force-with-lease', 'Jamais sur la branche par défaut ; force-with-lease')],
      ], { title: T('Forced operations', 'Opérations forcées') }),
      btn('', () => run('status'), { icon: 'refresh', kind: 'quiet', small: true, title: T('Refresh', 'Actualiser') })));
  }
  /** The branches not merged into main, repository by repository (local, on the forge, or both), and when the fleet was last fetched. */
  function waitingPanel(s) {
    const repos = s.repos.filter(r => r.enabled && r.cloned && (r.waiting?.length || (r.main && r.branch && r.branch !== r.main)));
    const total = repos.reduce((n, r) => n + (r.waiting?.length || 0), 0);
    const every = s.fetchEvery > 0 ? T('fetched every ', 'récupéré toutes les ') + s.fetchEvery + ' min' : T('periodic fetch off (corral.fetchMinutes)', 'récupération périodique coupée (corral.fetchMinutes)');
    const sub = (total ? total + T(' branch(es) in ', ' branche(s) dans ') + repos.filter(r => r.waiting?.length).length + T(' repositories', ' dépôts') : T('Nothing waits beside main', 'Rien n’attend à côté de main')) + ' · ' + every + (s.lastFetch ? ' · ' + T('last ', 'dernière ') + ago(new Date(s.lastFetch).toISOString()) : '');
    if (!repos.length) return panel({ title: T('Branches waiting', 'Branches en attente'), sub });
    const where = b => (b.local && b.remote ? T('local and forge', 'local et forge') : b.local ? T('local only', 'local seulement') : T('forge only', 'forge seulement'));
    return panel({ title: T('Branches waiting', 'Branches en attente'), sub }, rows(...repos.map(r => {
      const own = (r.waiting || []).filter(b => !b.bot), bots = (r.waiting || []).filter(b => b.bot);
      return row({
        icon: 'branch', title: r.name, onclick: () => repo?.openByName(r.name, 'branches'),
        sub: [r.branch && r.branch !== r.main ? state(T('on ', 'sur ') + r.branch, 'warn') : null,
          ...own.slice(0, 6).map(b => h('span', { class: 'tag mono', title: where(b) + ' · ' + ago(b.date) }, (b.local ? '' : '◦ ') + b.name)),
          own.length > 6 ? tag('+' + (own.length - 6)) : null,
          bots.length ? tag(bots.length + T(' update bot(s)', ' bot(s) de mise à jour')) : null],
      });
    })));
  }

  function fleetScreen() {
    const s = f();
    if (!s?.where) return noStarter();
    const input = h('input', { class: 'input', placeholder: t('fleet.addHint'), 'aria-label': t('fleet.add'), id: 'fleet-add', onkeydown: e => { if (e.key === 'Enter') add(); } });
    const add = () => { if (input.value.trim()) post('fleet:add', { name: input.value.trim(), clone: true }); };
    S.fleetScope ||= 'all';
    const scoped = s.repos.filter(r => S.fleetScope === 'all' || (S.fleetScope === 'enabled' && r.enabled) || (S.fleetScope === 'cloned' && r.cloned));
    const scopeCounts = { all: s.repos.length, enabled: s.repos.filter(r => r.enabled).length, cloned: s.repos.filter(r => r.cloned).length };
    const counts = { all: scoped.length, missing: scoped.filter(r => r.enabled && !r.cloned).length, changed: scoped.filter(r => r.changes).length, behind: scoped.filter(r => r.behind).length, disabled: scoped.filter(r => !r.enabled).length };
    // the scope (all, enabled, cloned) combines with the state filter and the search; "select" takes what passes all three
    const inScope = r => S.fleetScope === 'all' || (S.fleetScope === 'enabled' && r.enabled) || (S.fleetScope === 'cloned' && r.cloned);
    const pass = r => inScope(r) && (S.fleetFilter === 'all' || (S.fleetFilter === 'missing' && r.enabled && !r.cloned) || (S.fleetFilter === 'changed' && r.changes) || (S.fleetFilter === 'behind' && r.behind) || (S.fleetFilter === 'disabled' && !r.enabled)) && r.name.toLowerCase().includes(S.fleetQuery.toLowerCase());
    const list = s.repos.filter(pass);
    // selection for the actions on several repositories (kept across renders, cleaned of names that left repos.txt)
    S.fleetPick ||= new Set();
    for (const n of [...S.fleetPick]) if (!s.repos.some(r => r.name === n)) S.fleetPick.delete(n);
    const picked = [...S.fleetPick];
    const selecting = !!S.fleetSelecting;
    const toggleSelect = () => { S.fleetSelecting = !selecting; if (selecting) S.fleetPick.clear(); render(); };
    const shownAll = list.length > 0 && list.every(r => S.fleetPick.has(r.name));
    const pickShown = () => { for (const r of list) shownAll ? S.fleetPick.delete(r.name) : S.fleetPick.add(r.name); render(); };
    const pickBox = r => h('input', { type: 'checkbox', class: 'pick', 'aria-label': r.name, checked: S.fleetPick.has(r.name), onclick: e => e.stopPropagation(), onchange: e => { e.target.checked ? S.fleetPick.add(r.name) : S.fleetPick.delete(r.name); render(); } });
    const allBox = h('input', { type: 'checkbox', class: 'pick', title: T('Select what is shown', 'Sélectionner ce qui est affiché'), checked: list.length > 0 && list.every(r => S.fleetPick.has(r.name)), onchange: e => { for (const r of list) e.target.checked ? S.fleetPick.add(r.name) : S.fleetPick.delete(r.name); render(); } });
    const bulk = (action, extra) => { post('fleet:bulk', { action, names: picked, ...extra }); if (action === 'remove') S.fleetPick.clear(); };
    const bulkBar = selecting ? h('div', { class: 'bulk-bar' }, h('strong', null, picked.length + T(' selected', ' sélectionné(s)')),
      btn(shownAll ? T('Unselect what is shown', 'Désélectionner ce qui est affiché') : T('Select what is shown', 'Sélectionner ce qui est affiché') + ' (' + list.length + ')', pickShown, { icon: 'check', small: true, kind: 'quiet', disabled: !list.length }),
      h('span', { class: 'sep-v' }),
      btn(T('Enable', 'Activer'), () => bulk('on'), { icon: 'eye', small: true }), btn(T('Disable', 'Désactiver'), () => bulk('off'), { icon: 'eyeOff', small: true }),
      btn(t('act.clone'), () => bulk('clone'), { icon: 'clone', small: true }), btn(t('act.fetch'), () => bulk('fetch'), { icon: 'download', small: true }), btn(t('act.pull'), () => bulk('pull'), { icon: 'sync', small: true }),
      btn(t('act.check'), () => bulk('check'), { icon: 'shield', small: true }), btn(T('Add to VS Code', 'Ajouter à VS Code'), () => bulk('folder'), { icon: 'plus', small: true }),
      btn(T('Tidy update bots', 'Ranger les bots'), () => bulk('bots'), { icon: 'pr', small: true, title: T('Dependabot and Renovate pull requests: superseded or failing for a week closed, leftover branches deleted', 'PR Dependabot et Renovate : remplacées ou en échec depuis une semaine fermées, branches restantes supprimées') }),
      btn(T('Clean up branches', 'Nettoyer les branches'), () => bulk('prune'), { icon: 'branch', small: true, title: T('Merged branches, local and on the forge', 'Branches fusionnées, locales et sur la forge') }),
      btn(T('Overwrite…', 'Écraser…'), () => bulk('overwrite'), { icon: 'warn', small: true, disabled: !picked.length, title: T('The local becomes origin’s, or origin the local: shown first, the replaced side kept aside', 'Le local devient celui d’origin, ou origin le local : montré d’abord, le côté remplacé gardé de côté') }),
      h('span', { class: 'grow' }), btn(t('act.remove'), () => bulk('remove'), { icon: 'x', small: true }), btn(t('act.delete'), () => bulk('delete'), { icon: 'trash', small: true, kind: 'danger', title: t('act.deleteHint'), disabled: !picked.length }), btn('', toggleSelect, { icon: 'x', kind: 'quiet', small: true, title: T('Stop selecting', 'Arrêter la sélection') })) : null;
    const awayCount = s.repos.filter(r => r.enabled && r.cloned && r.main && r.branch && r.branch !== r.main).length;
    return h('div', { class: 'stack' }, starterGitPanel(),
      h('div', { class: 'toolbar' },
        h('div', { class: 'join' }, input, btn(t('fleet.add'), add, { icon: 'plus', kind: 'primary' })),
        btn(t('fleet.init'), () => post('fleet:init'), { icon: forgeIcon(s.forge) }),
        btn(t('fleet.remote'), () => post('fleet:remote'), { icon: 'globe' }),
        h('span', { class: 'grow' }),
        btn(t('fleet.cloneAll'), () => post('fleet:cloneAll'), { icon: 'clone' }),
        btn(t('fleet.fetchAll'), () => post('fleet:fetch'), { icon: 'download' }),
        btn(t('fleet.pullAll'), () => post('fleet:pull'), { icon: 'sync' }),
        btn(T('All on main', 'Tout sur main') + (awayCount ? ' (' + awayCount + ')' : ''), () => post('fleet:main'), { icon: 'branch', title: T('Every enabled clone back on its default branch, forward to origin; a clone with local changes is left as it is', 'Chaque clone activé revient sur sa branche par défaut, avancé jusqu’à origin ; un clone avec des modifications locales reste tel quel') }),
        btn(T('Overwrite all…', 'Tout écraser…'), () => post('fleet:overwrite'), { icon: 'warn', title: T('Every enabled clone that differs from origin: the local becomes origin’s, or origin the local. Shown first, the replaced side kept aside', 'Chaque clone activé qui diffère d’origin : le local devient celui d’origin, ou origin le local. Montré d’abord, le côté remplacé gardé de côté') }),
        ...slotButtons('fleet', { names: [...(S.fleetPick || [])] }, { placement: 'toolbar', small: false }),
        menuBtn([...(slotMenu('fleet', { names: [...(S.fleetPick || [])] }, { excludePlacement: 'toolbar' }).length ? [...slotMenu('fleet', { names: [...(S.fleetPick || [])] }, { excludePlacement: 'toolbar' }), 'sep'] : []), ...(isSimple() ? [[T('Switch to the full mode', 'Passer en mode complet'), 'fleet', () => post('mode:set', { mode: 'full' })]] : [[t('fleet.edit'), 'edit', () => post('fleet:edit')], [t('fleet.workspace'), 'window', () => post('fleet:workspace')], [t('fleet.delete'), 'trash', () => post('fleet:delete')], 'sep', [T('Set up another workspace', 'Mettre en place un autre espace de travail'), 'clone', () => post('starter:init')]])], { small: false })),
      isSimple() ? note(T('Simple mode: the repositories are the git folders open in VS Code', 'Mode simple : les dépôts sont les dossiers git ouverts dans VS Code') + ' (' + s.where.workspace + ')' + T('; nothing of Corral is written in them.', ' ; rien de Corral n’y est écrit.') + (s.where.outside?.length ? T(' Left out (other parent folder): ', ' Laissés de côté (autre dossier parent) : ') + s.where.outside.map(x => x.split(/[\\/]/).pop()).join(', ') : '')) : null,
      waitingPanel(s),
      bulkBar,
      panel({ actions: [selecting ? allBox : null, btn(T('Select', 'Sélectionner'), toggleSelect, { icon: 'check', small: true, kind: selecting ? 'primary' : '', title: T('Show the boxes to act on several repositories', 'Afficher les cases pour agir sur plusieurs dépôts') }),
        segmented(['all', 'enabled', 'cloned'].map(k => ({ id: k, label: k === 'all' ? T('Fleet', 'Flotte') : k === 'enabled' ? T('Enabled', 'Activés') : T('Cloned', 'Clonés'), count: scopeCounts[k] })), S.fleetScope, k => { S.fleetScope = k; render(); }),
        segmented(['all', 'missing', 'changed', 'behind', 'disabled'].map(k => ({ id: k, label: t('fleet.' + k), count: counts[k] })), S.fleetFilter, k => { S.fleetFilter = k; render(); }), h('span', { class: 'grow' }), h('label', { class: 'search-field' }, ic('search'), h('input', { class: 'input', placeholder: t('search'), value: S.fleetQuery, id: 'fleet-q', oninput: e => { S.fleetQuery = e.target.value; renderKeepFocus(); } }))] },
        !s.repos.length ? empty('fleet', t('fleet.empty'), '') : list.length ? rows(...list.map(r => {
          const score = s.conformity?.[r.name];
          return row({
            icon: selecting ? pickBox(r) : (r.cloned ? 'folder' : 'clone'), cls: (r.enabled ? '' : 'off') + (selecting && S.fleetPick.has(r.name) ? ' picked' : ''), onclick: selecting ? () => { S.fleetPick.has(r.name) ? S.fleetPick.delete(r.name) : S.fleetPick.add(r.name); render(); } : undefined, title: r.name, onTitle: r.cloned ? () => repo?.openByName(r.name, 'source') : null,
            sub: [r.cloned && r.branch ? h('span', { class: 'mono' }, r.branch) : null, repoState(r), score ? h('span', { class: 'num' }, score.ok + '/' + score.total + ' ' + t('conf.score')) : null],
            actions: [
              !r.cloned && r.enabled ? btn(r.folder ? T('Import local folder', 'Importer le dossier local') : t('act.clone'), () => post('fleet:clone', { name: r.name }), { icon: r.folder ? 'upload' : 'clone', small: true, title: r.folder ? T('Attach to the forge and review files before publishing', 'Rattacher à la forge et vérifier les fichiers avant publication') : t('act.clone') }) : null,
              r.cloned ? btn('', () => post('fleet:fetch', { name: r.name }), { icon: 'download', kind: 'quiet', small: true, title: t('act.fetch') }) : null,
              r.cloned ? btn('', () => post('fleet:pull', { name: r.name }), { icon: 'sync', kind: 'quiet', small: true, title: t('act.pull') }) : null,
              menuBtn([
                r.cloned && [t('act.open'), 'source', () => repo?.openByName(r.name, 'source')],
                r.cloned && [t('nav.branches'), 'branch', () => repo?.openByName(r.name, 'branches')],
                r.cloned && [t('act.check'), 'shield', () => { S.openRepo = r.name; go('conformity'); post('conform:check', { repo: r.name }); }],
                'sep',
                r.cloned && [t('act.addFolder'), 'plus', () => post('fleet:addFolder', { name: r.name })],
                r.cloned && [t('act.window'), 'window', () => post('fleet:openWindow', { name: r.name })],
                (r.cloned || r.folder) && [t('act.reveal'), 'folder', () => post('fleet:reveal', { name: r.name })],
                'sep',
                [r.enabled ? t('act.disable') : t('act.enable'), r.enabled ? 'eyeOff' : 'eye', () => post('fleet:toggle', { name: r.name, enabled: !r.enabled })],
                [t('act.up'), 'up', () => post('fleet:move', { name: r.name, step: -1 })],
                [t('act.down'), 'down', () => post('fleet:move', { name: r.name, step: 1 })],
                [t('act.remove'), 'x', () => post('fleet:remove', { name: r.name })],
                !isSimple() && [t('act.delete'), 'trash', () => post('fleet:delete', { name: r.name }), 'danger'],
              ]),
            ],
          });
        })) : h('p', { class: 'muted', style: 'padding:14px;margin:0' }, T('Nothing matches.', 'Rien ne correspond.'))),
      ...(S.remote?.groups || []).map(g => panel({ title: t('fleet.remoteTitle', { forge: g.label }), actions: g.repos.length ? [btn(t('fleet.delete'), () => post('fleet:delete'), { icon: 'trash', small: true, title: t('act.deleteHint') })] : [] }, g.repos.length ? rows(...g.repos.map(r => row({ icon: r.private ? 'lock' : 'globe', title: r.name, sub: [h('span', null, r.private ? T('private', 'privé') : 'public')], actions: [g.main ? btn(t('fleet.add'), () => post('fleet:add', { name: r.name, clone: true }), { icon: 'plus', small: true }) : null, btn('', () => post('fleet:delete', { name: g.place + '/' + r.name }), { icon: 'trash', kind: 'quiet', small: true, title: t('act.delete') })] }))) : h('p', { class: 'muted', style: 'padding:14px;margin:0' }, g.error || t('fleet.remoteNone')))),
      s.strays?.length ? panel({ title: t('fleet.strays') }, rows(...s.strays.map(n => row({ icon: 'folder', title: n, actions: [btn(t('fleet.addStray'), () => post('fleet:add', { name: n, clone: false }), { icon: 'plus', small: true }), btn('', () => post('fleet:delete', { name: n }), { icon: 'trash', kind: 'quiet', small: true, title: t('act.delete') })] })))) : null);
  }

  const CHECK_TITLES = {
    cloned: ['Cloned', 'Cloné'], origin: ['Origin', 'Origin'], readme: ['README', 'README'], license: ['LICENSE', 'LICENSE'], gitignore: ['.env ignored', '.env ignorés'], 'env-tracked': ['No .env tracked', 'Pas de .env suivi'],
    environment: ['ENVIRONMENT.md', 'ENVIRONMENT.md'], dependabot: ['Dependency updates', 'Dépendances'], codeowners: ['CODEOWNERS', 'CODEOWNERS'], contract: ['CI contract', 'Contrat CI'], pipeline: ['Pipeline', 'Pipeline'], guard: ['Guard hook', 'Garde-fou'], clean: ['In step', 'À jour'],
  };
  const checkTitle = id => (CHECK_TITLES[id] || [id, id])[lang === 'fr' ? 1 : 0];

  function conformityScreen() {
    const s = f();
    if (!s?.where) return noStarter();
    const results = S.conformity;
    const names = s.repos.filter(r => r.enabled).map(r => r.name);
    const top = h('div', { class: 'toolbar' }, btn(t('conf.checkAll'), () => post('conform:all'), { icon: 'shield', kind: 'primary' }), h('span', { class: 'muted small' }, t('conf.legend')));
    if (!Object.keys(results).length) return h('div', { class: 'stack' }, top, panel({}, empty('shield', t('conf.none'), '')));
    const ids = Object.keys(CHECK_TITLES);
    const body = h('tbody');
    for (const name of names) {
      const rs = results[name];
      body.append(h('tr', { class: S.openRepo === name ? 'open' : '' },
        h('th', { scope: 'row' }, h('button', { class: 'link', onclick: () => { S.openRepo = S.openRepo === name ? null : name; render(); } }, name)),
        ...ids.map(id => { const r = rs?.find(x => x.id === id); return h('td', { class: 'cell ' + (!r ? 'none' : r.ok ? 'yes' : r.ok === null ? 'na' : 'no'), title: r?.detail || '' }, !r ? '' : r.ok ? ic('check') : r.ok === null ? '·' : ic('x')); }),
        h('td', null, btn('', () => post('conform:check', { repo: name }), { icon: 'refresh', kind: 'quiet', small: true, title: t('conf.check') }))));
      if (S.openRepo === name && rs) {
        const missing = rs.filter(r => r.ok === false);
        body.append(h('tr', { class: 'detail-row' }, h('td', { colspan: ids.length + 2 }, h('div', { class: 'stack sm' },
          h('ul', { class: 'checklist' }, ...rs.map(r => h('li', { class: r.ok ? 'yes' : r.ok === null ? 'na' : 'no' }, r.ok ? ic('check') : r.ok === null ? ic('dot') : ic('x'), h('span', null, checkTitle(r.id), r.detail && !r.ok ? h('small', { class: 'muted' }, ' · ' + r.detail) : null)))),
          h('div', { class: 'row' }, missing.length ? btn(t('conf.fix'), () => post('conform:fix', { repo: name, ids: missing.map(r => r.id) }), { icon: 'wand', kind: 'primary' }) : null, btn(t('nav.ci'), () => repo?.openByName(name, 'ci'), { icon: 'ci' }), btn(t('nav.vault'), () => { S.vaultScope = name; go('vault'); }, { icon: 'lock' }))))));
      }
    }
    return h('div', { class: 'stack' }, top, h('section', { class: 'panel scroll-x' }, h('table', { class: 'matrix' }, h('thead', null, h('tr', null, h('th', null, ''), ...ids.map(id => h('th', { title: checkTitle(id) }, h('span', null, checkTitle(id)))), h('th', null, ''))), body)));
  }
  /** The environments of the vault, in their order (CORRAL_ENVIRONMENTS). */
  const ENVS = () => (f()?.environments || [{ id: 'dev' }, { id: 'staging' }, { id: 'prod' }]).map(e => e.id);
  /** The list of environments of the vault, kept in corral.env (CORRAL_ENVIRONMENTS). */
  async function editEnvironments() {
    const now = (f().environments || []).map(e => e.id + (e.forge && e.forge !== (e.id === 'prod' ? 'production' : e.id) ? '=' + e.forge : '')).join(', ');
    const r = await ask({ title: T('Environments of the vault', 'Environnements du coffre'), confirm: T('Save', 'Enregistrer'),
      text: T('In order, separated by commas. dev is the computer, prod is always there. eu=production-eu: the environment eu of the vault is named production-eu on the forge. An environment taken off the list keeps its values in the vault, unseen.', 'Dans l’ordre, séparés par des virgules. dev est l’ordinateur, prod est toujours là. eu=production-eu : l’environnement eu du coffre s’appelle production-eu sur la forge. Un environnement retiré de la liste garde ses valeurs dans le coffre, sans les montrer.'),
      fields: [{ id: 'list', label: T('Environments', 'Environnements'), value: now, mono: true, required: true, placeholder: 'dev, qa, staging, prod' }] });
    if (r) post('env:set', { key: 'CORRAL_ENVIRONMENTS', value: r.list.replace(/\s+/g, ' ').trim() });
  }
  /** Edit a key: in one environment, or the same value in all of them; the value is asked next, hidden for a secret. */
  async function editVaultKey(k) {
    const has = ENVS().filter(e => (k.envs || []).includes(e));
    const label = e => e + (has.includes(e) ? '' : T(' (empty)', ' (vide)'));
    const r = await ask({ title: t('vault.edit') + ' · ' + k.key, text: T('The value is asked next, hidden for a secret. The other environments keep theirs.', 'La valeur est demandée ensuite, masquée pour un secret. Les autres environnements gardent la leur.'), confirm: T('Next', 'Suivant'),
      fields: [{ id: 'env', label: t('vault.env'), type: 'select', value: 'all', options: [{ value: 'all', label: T('All environments (the same value)', 'Tous les environnements (même valeur)') }, ...ENVS().map(e => ({ value: e, label: label(e) }))] }] });
    if (r) post('vault:set', { scope: k.scope, key: k.key, env: r.env, plain: !k.secret });
  }

  async function addEnvKey() {
    const r = await ask({ title: t('env.add'), fields: [{ id: 'key', label: T('Key', 'Clé'), placeholder: 'MY_KEY', mono: true, required: true, pattern: /^[A-Z_][A-Z0-9_]*$/i, patternHint: T('Letters, digits and _', 'Lettres, chiffres et _') }, { id: 'value', label: T('Value (empty for a secret: it is asked hidden)', 'Valeur (vide pour un secret : elle est demandée masquée)') }] });
    if (r) post('env:set', { key: r.key.toUpperCase(), ...(r.value ? { value: r.value } : {}) });
  }

  function envScreen() {
    const s = f();
    if (!s?.where) return noStarter();
    const top = h('div', { class: 'toolbar' },
      h('label', { class: 'search-field' }, ic('search'), h('input', { class: 'input', id: 'env-q', placeholder: t('env.filter'), value: S.envFilter, oninput: e => { S.envFilter = e.target.value; renderKeepFocus(); } })),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: S.envSetOnly, onchange: e => { S.envSetOnly = e.target.checked; render(); } }), h('span', null, t('env.unsetOnly'))),
      h('span', { class: 'grow' }), btn(T('Detect values', 'Détecter les valeurs'), () => post('env:detect'), { icon: 'wand', title: T('The owner, from the forge account; never overwrites. The organization and the forge are read from the git remote.', 'Le propriétaire, d’après le compte de la forge ; ne remplace rien. L’organisation et la forge sont lues dans le remote git.') }), btn(t('env.add'), addEnvKey, { icon: 'plus' }), btn(t('env.open'), () => post('env:edit'), { icon: 'edit' }));
    if (!S.env) return h('div', { class: 'stack' }, top, h('p', { class: 'muted' }, t('loading')));
    const list = (S.env.rows || []).filter(r => (!S.envSetOnly || r.set) && (r.key + ' ' + r.description).toLowerCase().includes(S.envFilter.toLowerCase()));
    const groups = {};
    for (const r of list) (groups[r.group] ||= []).push(r);
    const stale = (S.env.rows || []).filter(r => r.clean);
    return h('div', { class: 'stack' }, top, !S.env.exists ? note(t('env.missingFile')) : null,
      stale.length ? note(stale.length + T(' key(s) of corral.env are there for nothing: unused, already known, or with another place.', ' clé(s) de corral.env y sont pour rien : inutilisées, déjà connues, ou avec une autre place.'), 'warn', btn(T('Clean up', 'Nettoyer'), () => post('env:clean'), { icon: 'wand', small: true, kind: 'primary' })) : null,
      ...['retired', 'forge', 'workspace', 'governance', 'runners', 'tracker', 'docs', 'audit', 'ai', 'custom'].filter(g => groups[g]?.length).map(g => panel({ title: t('grp.' + g), actions: [h('span', { class: 'muted small num' }, groups[g].filter(r => r.set).length + ' / ' + groups[g].length)] },
        ...groups[g].map(r => h('div', { class: 'kvrow' },
          h('div', { class: 'k' }, h('code', null, r.key), h('small', { class: 'muted' }, r.retired || r.description), r.clean && !r.retired ? h('small', { class: 'state warn' }, r.cleanWhy) : null, r.get ? h('div', null, getLink(r.get)) : null),
          h('div', { class: 'v' }, r.secret || r.process || r.retired ? h('span', { class: 'mono muted grow' }, r.set ? r.shown : '·') : h('input', { class: 'input mono', value: r.source === 'file' ? r.shown : '', placeholder: ['default', 'process', 'derived'].includes(r.source) ? r.shown : '', 'aria-label': r.key, onchange: e => post('env:set', { key: r.key, value: e.target.value }) }), state(t('env.source.' + r.source), r.source === 'unset' ? 'off' : r.source === 'file' ? 'ok' : 'info')),
          h('div', { class: 'r-act' }, r.secret && !r.process && !r.retired ? btn(r.set ? t('env.change') : t('env.set'), () => post('env:set', { key: r.key }), { icon: 'key', small: true }) : null, r.source === 'file' ? btn('', () => post('env:unset', { key: r.key }), { icon: 'trash', kind: 'quiet', small: true, title: t('env.unset') }) : null))))));
  }

  async function addVaultKey() {
    const r = await ask({ title: t('vault.addKey'), text: T('The value is asked next, hidden.', 'La valeur est demandée ensuite, masquée.'), fields: [{ id: 'key', label: T('Key', 'Clé'), placeholder: 'API_KEY', mono: true, required: true, pattern: /^[A-Za-z_][A-Za-z0-9_]*$/ }, { id: 'env', label: T('Environments', 'Environnements'), type: 'checks', value: ENVS().join(','), options: ENVS(), required: true }] });
    if (r) post('vault:set', { scope: S.vaultScope === '*' ? 'shared' : S.vaultScope, key: r.key, env: r.env });
  }

  /** The form of an import: the scope, then for each key of the file the environments it goes into. Names only: the values stay with Corral. */
  async function importVault(plan) {
    const inv = f()?.vault?.inventory || [], ENV = ENVS(), rows = plan.keys.filter(k => !k.empty), empty = plan.keys.filter(k => k.empty);
    const st = { scope: plan.scope, keep: false, picks: new Map(rows.map(k => [k.key, new Set(plan.envs)])), secret: new Map(rows.map(k => [k.key, k.secret])) };
    const there = key => inv.find(x => x.scope === st.scope)?.keys.find(k => k.key === key);
    const box = (on, some, fn, label) => { const c = h('input', { type: 'checkbox', checked: on, 'aria-label': label, title: label, onchange: e => { fn(e.target.checked); draw(); } }); c.indeterminate = !on && some; return c; };
    const holder = h('div', { class: 'stack sm' });
    const draw = () => {
      const at = holder.querySelector('.imp-list')?.scrollTop || 0;
      let replaced = 0;
      const body = rows.map(k => {
        const mine = st.picks.get(k.key), old = there(k.key);
        return h('tr', { class: mine.size ? '' : 'off' },
          h('td', { class: 'v-key', 'data-label': T('Key', 'Clé') }, h('code', null, k.key), old ? null : h('button', { type: 'button', class: 'tag action', title: T('Change', 'Changer'), onclick: () => { st.secret.set(k.key, !st.secret.get(k.key)); draw(); } }, st.secret.get(k.key) ? t('vault.secretOn') : t('vault.secretOff'))),
          ...ENV.map(e => { const has = !!old?.envs.includes(e), on = mine.has(e); if (has && on) replaced++;
            return h('td', { class: 'v-env', 'data-label': e }, h('label', { class: 'check' }, box(on, false, v => (v ? mine.add(e) : mine.delete(e)), k.key + ' · ' + e), has ? h('span', { class: 'small ' + (on && !st.keep ? 'warn' : 'faint') }, on && !st.keep ? T('replaced', 'remplacée') : T('there', 'déjà là')) : null)); }));
      });
      const all = e => rows.every(k => st.picks.get(k.key).has(e)), some = e => rows.some(k => st.picks.get(k.key).has(e));
      const setAll = (e, v) => { for (const k of rows) v ? st.picks.get(k.key).add(e) : st.picks.get(k.key).delete(e); };
      holder.replaceChildren(
        h('p', { class: 'muted', style: 'margin:0' }, plan.file + ' · ' + rows.length + ' ' + T(rows.length === 1 ? 'key' : 'keys', rows.length === 1 ? 'clé' : 'clés') + '. ' + T('Tick the environments of the whole file, then change a key if it needs another one.', 'Cochez les environnements de tout le fichier, puis changez une clé si elle en demande d’autres.')),
        field(t('vault.scope'), h('select', { class: 'input', onchange: e => { st.scope = e.target.value; draw(); } }, ...['shared', ...new Set([...inv.map(x => x.scope), ...f().repos.map(r => r.name)].filter(x => x !== 'shared'))].map(sc => h('option', { value: sc, selected: sc === st.scope }, sc === 'shared' ? t('vault.shared') : sc)))),
        field(T('Whole file', 'Tout le fichier'), h('div', { class: 'checks' }, ...ENV.map(e => h('label', { class: 'check' }, box(all(e), some(e), v => setAll(e, v), T('Every key in ', 'Toutes les clés en ') + e), h('span', null, e))))),
        h('div', { class: 'v-wrap imp-list' }, h('table', { class: 'v-table' + (ENV.length > 4 ? ' v-many' : '') }, h('thead', null, h('tr', null, h('th', null, T('Key', 'Clé')), ...ENV.map(e => h('th', null, e)))), h('tbody', null, ...body))),
        replaced || st.keep ? h('label', { class: 'check' }, box(st.keep, false, v => { st.keep = v; }, T('Keep the values already there', 'Garder les valeurs déjà là')), h('span', null, T('Keep the values already there', 'Garder les valeurs déjà là') + (st.keep ? '' : ' (' + replaced + ' ' + T('would be replaced', replaced === 1 ? 'serait remplacée' : 'seraient remplacées') + ')'))) : null,
        empty.length ? h('p', { class: 'faint small', style: 'margin:0' }, T('Without a value in the file, left out: ', 'Sans valeur dans le fichier, laissées de côté : ') + empty.map(k => k.key).join(', ')) : null);
      const list = holder.querySelector('.imp-list'); if (list) list.scrollTop = at;
    };
    draw();
    const r = await ask({ title: t('vault.import'), text: holder, confirm: T('Import', 'Importer'), wide: true, check: () => ([...st.picks.values()].some(x => x.size) ? '' : T('Tick at least one environment.', 'Cochez au moins un environnement.')) });
    if (!r) return post('vault:importCancel', { ask: plan.ask });
    post('vault:importApply', { ask: plan.ask, scope: st.scope, keep: st.keep, keys: Object.fromEntries(rows.map(k => [k.key, { envs: [...st.picks.get(k.key)], ...(there(k.key) ? {} : { secret: st.secret.get(k.key) }) }])) });
    S.vaultScope = st.scope; S.resolved = null; render();
  }

  function vaultScreen() {
    const s = f();
    if (!s?.where) return noStarter();
    const v = s.vault || {};
    if (!v.exists) return panel({}, empty('lock', t('vault.none'), t('vault.noneText'), btn(t('vault.create'), () => post('vault:init'), { icon: 'plus', kind: 'primary' }), btn(T('Import a protected file', 'Importer un fichier protégé'), () => post('vault:importFile'), { icon: 'import' })));
    if (!v.unlocked) return panel({}, empty('lock', t('vault.locked'), t('vault.lockedText'), btn(t('vault.unlock'), () => post('vault:unlock'), { icon: 'unlock', kind: 'primary' })));
    const inv = v.inventory || [];
    const scopes = ['shared', ...new Set([...inv.map(x => x.scope).filter(x => x !== 'shared'), ...s.repos.map(r => r.name)])];
    // one big table: a row per key, a column per environment; "all" lists every scope with a column for it
    const all = S.vaultScope === '*';
    const entries = all ? inv.flatMap(x => x.keys.map(k => ({ ...k, scope: x.scope }))) : (inv.find(x => x.scope === S.vaultScope)?.keys || []).map(k => ({ ...k, scope: S.vaultScope }));
    const scopeName = sc => (sc === 'shared' ? t('vault.shared') : sc);
    const removeIn = (k, e) => btn('', () => { delete S.revealed[k.scope + '|' + k.key + '|' + e]; post('vault:unset', { scope: k.scope, key: k.key, env: e }); }, { icon: 'trash', kind: 'quiet', small: true, title: T('Delete in ', 'Supprimer en ') + e + T(' only', ' seulement') });
    const mark = (k, e, on) => btn('', () => post('vault:undefined', { scope: k.scope, key: k.key, env: e, on }), { icon: on ? 'minus' : 'refresh', kind: 'quiet', small: true, title: on ? T('Leave undefined in ', 'Laisser indéfinie en ') + e + T(', on purpose: nobody asks for it any more', ', volontairement : plus personne ne la demande') : T('Expect a value again in ', 'Attendre de nouveau une valeur en ') + e });
    const cell = (k, e) => {
      const has = k.envs.includes(e);
      const id = k.scope + '|' + k.key + '|' + e;
      const shown = S.revealed[id];
      if (!has && (k.pending || []).includes(e)) return h('td', { class: 'v-env todo', 'data-label': e },
        h('div', { class: 'v-val' }, h('button', { class: 'tag action warn', onclick: () => post('vault:set', { scope: k.scope, key: k.key, env: e, plain: !k.secret }), title: k.note || T('Fill in', 'Remplir') }, T('to fill', 'à remplir')),
          h('span', { class: 'v-tools' }, k.url ? btn('', () => post('open:url', { url: k.url }), { icon: 'external', kind: 'quiet', small: true, title: (k.note ? k.note + ' · ' : '') + T('Where to find it', 'Où la trouver') }) : null, mark(k, e, true), removeIn(k, e))));
      if (!has && (k.none || []).includes(e)) return h('td', { class: 'v-env', 'data-label': e },
        h('div', { class: 'v-val' }, h('button', { class: 'tag action', onclick: () => post('vault:set', { scope: k.scope, key: k.key, env: e, plain: !k.secret }), title: T('No value, on purpose. Click to give one.', 'Sans valeur, volontairement. Cliquez pour en donner une.') }, T('undefined', 'indéfinie')), h('span', { class: 'v-tools' }, mark(k, e, false))));
      if (!has) return h('td', { class: 'v-env none', 'data-label': e }, h('div', { class: 'v-val' }, h('span', { class: 'faint v-text' }, '·'), h('span', { class: 'v-tools' }, mark(k, e, true))));
      return h('td', { class: 'v-env', 'data-label': e },
        h('div', { class: 'v-val' }, h('span', { class: 'mono v-text' }, shown !== undefined ? shown : '••••••'),
          h('span', { class: 'v-tools' },
            btn('', () => (shown !== undefined ? (delete S.revealed[id], render()) : post('vault:reveal', { scope: k.scope, key: k.key, env: e })), { icon: shown !== undefined ? 'eyeOff' : 'eye', kind: 'quiet', small: true, title: shown !== undefined ? t('vault.hide') : t('vault.reveal') }),
            btn('', () => post('vault:copy', { scope: k.scope, key: k.key, env: e }), { icon: 'copy', kind: 'quiet', small: true, title: t('vault.copy') }), removeIn(k, e))));
    };
    const keys = entries.length ? h('div', { class: 'v-wrap' }, h('table', { class: 'v-table' + (ENVS().length > 4 ? ' v-many' : '') },
      h('thead', null, h('tr', null, h('th', null, T('Key', 'Clé')), all ? h('th', null, T('Scope', 'Portée')) : null, h('th', null, T('Kind', 'Nature')), ...ENVS().map(e => h('th', null, e)), h('th', { class: 'v-act' }, ''))),
      h('tbody', null, ...entries.map(k => h('tr', null,
        h('td', { class: 'v-key', 'data-label': T('Key', 'Clé') }, h('code', null, k.key), k.note ? h('div', { class: 'faint small' }, k.note) : null),
        all ? h('td', { 'data-label': T('Scope', 'Portée') }, h('button', { class: 'tag action', onclick: () => { S.vaultScope = k.scope; S.resolved = null; render(); } }, scopeName(k.scope))) : null,
        h('td', { 'data-label': T('Kind', 'Nature') }, h('button', { class: 'tag action', onclick: () => post('vault:secret', { scope: k.scope, key: k.key, secret: !k.secret }), title: T('Change', 'Changer') }, k.secret ? t('vault.secretOn') : t('vault.secretOff'))),
        ...ENVS().map(e => cell(k, e)),
        h('td', { class: 'v-act' }, h('div', { class: 'r-act' }, btn('', () => editVaultKey(k), { icon: 'edit', kind: 'quiet', small: true, title: t('vault.edit') }), btn('', () => post('vault:unset', { scope: k.scope, key: k.key }), { icon: 'trash', kind: 'quiet', small: true, title: T('Delete the whole key, in every environment', 'Supprimer toute la clé, dans tous les environnements') }))))))))
      : h('p', { class: 'muted', style: 'padding:14px;margin:0' }, t('vault.empty'));
    const res = S.resolved && S.resolved.repo === S.vaultScope && S.resolved.env === S.vaultEnv ? S.resolved.rows : null;
    return h('div', { class: 'stack' },
      h('div', { class: 'toolbar' }, state(t('vault.unlocked') + (v.source ? ' · ' + v.source : ''), 'ok'), h('span', { class: 'grow' }),
        btn(t('vault.addKey'), addVaultKey, { icon: 'plus', kind: 'primary' }), btn(t('vault.import'), () => { S.importAsk = Date.now().toString(36) + Math.random().toString(36).slice(2, 8); post('vault:import', { scope: S.vaultScope === '*' ? 'shared' : S.vaultScope, ask: S.importAsk }); }, { icon: 'import' }), btn(t('vault.lock'), () => post('vault:lock'), { icon: 'lock' }),
        menuBtn([[T('Environments…', 'Environnements…'), 'layers', editEnvironments], 'sep', [T('Export to a protected file', 'Exporter dans un fichier protégé'), 'export', () => post('vault:exportFile')], [T('Import a protected file', 'Importer un fichier protégé'), 'import', () => post('vault:importFile')], 'sep', [t('vault.backup'), 'download', () => post('vault:backup')], [t('vault.rekey'), 'key', () => post('vault:rekey')], 'sep', [t('vault.keySet'), 'key', () => post('vault:keySet')], [t('vault.keyUnset'), 'trash', () => post('vault:keyUnset'), 'danger']], { small: false })),
      s.environmentProblems?.length ? note(T('CORRAL_ENVIRONMENTS, not understood: ', 'CORRAL_ENVIRONMENTS, pas compris : ') + s.environmentProblems.join(', ') + T(' (small letters, digits and -)', ' (minuscules, chiffres et -)'), 'warn', btn(T('Correct', 'Corriger'), editEnvironments, { icon: 'edit', small: true })) : null,
      h('div', { class: 'v-scopes', role: 'tablist' }, ...['*', ...scopes].map(sc => { const n = sc === '*' ? inv.reduce((a, x) => a + x.keys.length, 0) : inv.find(x => x.scope === sc)?.keys.length || 0; return h('button', { class: 'v-scope' + (S.vaultScope === sc ? ' active' : ''), role: 'tab', 'aria-selected': S.vaultScope === sc ? 'true' : 'false', onclick: () => { S.vaultScope = sc; S.resolved = null; render(); } }, ic(sc === '*' ? 'table' : sc === 'shared' ? 'layers' : 'source'), h('span', null, sc === '*' ? T('All', 'Tout') : scopeName(sc)), n ? h('span', { class: 'count' }, n) : null); })),
      h('div', null,
          panel({ title: all ? T('Every key', 'Toutes les clés') : scopeName(S.vaultScope), sub: entries.length + ' ' + t(entries.length === 1 ? 'vault.key' : 'vault.keys') }, keys),
          S.vaultScope !== 'shared' && !all ? panel({ title: t('vault.resolve'), actions: [segmented(ENVS().map(e => ({ id: e, label: e })), S.vaultEnv, e => { S.vaultEnv = e; S.resolved = null; render(); post('vault:resolve', { repo: S.vaultScope, env: e }); }), btn(t('vault.run'), () => post('vault:run', { repo: S.vaultScope, env: S.vaultEnv }), { icon: 'play', small: true }), btn(t('vault.publish'), () => post('vault:publish', { repo: S.vaultScope, env: S.vaultEnv }), { icon: forgeIcon(S.fleet?.forge), small: true }), ...slotButtons('vault.publish', { repo: S.vaultScope, env: S.vaultEnv }), menuBtn([[t('vault.doc'), 'docs', () => post('vault:doc', { repo: S.vaultScope })], [t('vault.export'), 'copy', () => post('vault:export', { repo: S.vaultScope, env: S.vaultEnv })]])] },
            res ? (res.length ? h('div', { class: 'v-wrap' }, h('table', { class: 'v-table' }, h('thead', null, h('tr', null, h('th', null, T('Key', 'Clé')), h('th', null, T('Value', 'Valeur')), h('th', null, T('From', 'Origine')))), h('tbody', null, ...res.map(r => h('tr', null, h('td', { class: 'v-key', 'data-label': T('Key', 'Clé') }, h('code', null, r.key)), h('td', { 'data-label': T('Value', 'Valeur') }, h('span', { class: 'mono v-text' }, r.shown)), h('td', { 'data-label': T('From', 'Origine') }, tag(r.origin === 'repo' ? S.vaultScope : t('vault.shared')))))))) : h('p', { class: 'muted', style: 'padding:14px;margin:0' }, t('vault.empty'))) : h('div', { class: 'panel-b' }, btn(t('vault.resolve'), () => post('vault:resolve', { repo: S.vaultScope, env: S.vaultEnv }), { icon: 'eye' }))) : null));
  }

  // ---- terminal (one instance: the Terminal screen or the dock) ------------------------------------------------------------
  const term = (() => {
    const log = h('div', { class: 'term-log', role: 'log', 'aria-live': 'polite' });
    const input = h('input', { class: 'term-input', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'corral', placeholder: t('term.placeholder') });
    const suggest = h('div', { class: 'term-suggest' });
    const runBtn = h('button', { class: 'btn sm', type: 'button', onclick: () => (S.running ? post('term:cancel') : submit()) });
    const el = h('div', { class: 'term' }, log, h('div', { class: 'term-line' }, h('span', { class: 'term-prompt' }, 'corral', h('i', null, '›')), input, runBtn, btn('', () => post('term:open'), { icon: 'external', kind: 'quiet', small: true, title: t('term.vscode') })), suggest);
    const paintRun = () => runBtn.replaceChildren(ic(S.running ? 'stop' : 'play'), h('span', null, S.running ? t('term.cancel') : t('term.run')));
    paintRun();
    const write = (text, tone) => { log.append(h('div', { class: 'tl ' + (tone || '') }, String(text))); while (log.childElementCount > 1500) log.firstElementChild.remove(); log.scrollTop = log.scrollHeight; };
    write(t('term.welcome'), 'dim');
    function submit(text) {
      const line = (text ?? input.value).trim();
      if (!line) return;
      input.value = '';
      S.termHistory = [...S.termHistory.filter(x => x !== line), line].slice(-200);
      S.termAt = -1; keep();
      write('› corral ' + line.replace(/^corral\s+/, ''), 'cmd');
      if (/^(corral\s+)?clear$/.test(line)) { log.replaceChildren(); return; }
      S.running = true; paintRun();
      post('term:run', { line });
    }
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (!S.termHistory.length) return; S.termAt = S.termAt < 0 ? S.termHistory.length - 1 : Math.max(0, S.termAt - 1); input.value = S.termHistory[S.termAt]; }
      else if (e.key === 'ArrowDown') { e.preventDefault(); if (S.termAt < 0) return; S.termAt++; if (S.termAt >= S.termHistory.length) { S.termAt = -1; input.value = ''; } else input.value = S.termHistory[S.termAt]; }
      else if (e.key === 'Tab') { e.preventDefault(); post('term:complete', { line: input.value }); }
      else if (e.key === 'c' && e.ctrlKey && S.running) { e.preventDefault(); post('term:cancel'); }
      else if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); log.replaceChildren(); }
    });
    input.addEventListener('input', () => paintSuggest());
    function paintSuggest(words = []) {
      suggest.replaceChildren(...words.slice(0, 12).map(w => h('button', { class: 'tag action', onclick: () => { const parts = input.value.split(/\s+/); parts[parts.length - 1] = w; input.value = parts.join(' ') + ' '; input.focus(); suggest.replaceChildren(); } }, w)));
      if (!words.length && !input.value) suggest.replaceChildren(h('span', { class: 'muted small' }, t('term.suggest')), ...['status', 'forge', 'doctor', 'vault list', 'help'].map(c => h('button', { class: 'tag action', onclick: () => submit(c) }, c)));
    }
    paintSuggest();
    return {
      el, write, submit, input, done: () => { S.running = false; paintRun(); }, clear: () => log.replaceChildren(),
      complete: (line, items) => { if (line !== input.value) return; if (items.length === 1) { const parts = input.value.split(/\s+/); parts[parts.length - 1] = items[0]; input.value = parts.join(' ') + ' '; paintSuggest(); } else paintSuggest(items); },
      fill: text => { input.value = text; input.focus(); },
    };
  })();
  kit.term = term;
  function focusTerm() { setTimeout(() => term.input.focus(), 30); }
  const terminalScreen = () => h('div', { class: 'term-screen' }, term.el);

  function commandsScreen() {
    const groups = {};
    for (const c of S.commands) {
      if (!('corral ' + c.words.join(' ') + ' ' + c.use + ' ' + c.text).toLowerCase().includes(S.cmdQuery.toLowerCase())) continue;
      (groups[c.words[0]] ||= []).push(c);
    }
    return h('div', { class: 'stack' },
      h('div', { class: 'toolbar' }, h('label', { class: 'search-field wide' }, ic('search'), h('input', { class: 'input', id: 'cmd-q', placeholder: t('cmd.filter'), value: S.cmdQuery, oninput: e => { S.cmdQuery = e.target.value; renderKeepFocus(); } }))),
      ...Object.entries(groups).map(([g, list]) => panel({ title: 'corral ' + g }, rows(...list.map(c => row({
        title: 'corral ' + c.words.join(' ') + (c.use ? ' ' + c.use : ''), mono: true, sub: [h('span', null, c.text)],
        actions: [!c.use || /^\[/.test(c.use) ? btn(t('cmd.run'), () => { go('terminal'); term.submit(c.words.join(' ')); }, { icon: 'play', small: true }) : null, btn('', () => { S.dock = true; keep(); render(); term.fill('corral ' + c.words.join(' ') + ' '); }, { icon: 'edit', kind: 'quiet', small: true, title: t('cmd.fill') }), btn('', () => go(c.screen), { icon: 'chevron', kind: 'quiet', small: true, title: t('cmd.screen') + ' · ' + t('nav.' + c.screen) })],
      }))))));
  }

  function scriptsScreen() {
    const name = h('input', { class: 'input', placeholder: t('scripts.name'), id: 'sc-name' });
    const steps = h('textarea', { class: 'input mono', rows: 5, placeholder: 'fetch\npull\nstatus', id: 'sc-steps' });
    const list = Object.entries(S.scripts);
    return h('div', { class: 'cols' },
      h('div', { class: 'stack' },
        panel({ title: t('nav.scripts') }, list.length ? rows(...list.map(([n, st]) => row({ icon: 'script', title: n, sub: [h('span', { class: 'mono ellipsis' }, st.join('  ;  '))], actions: [btn(t('scripts.run'), () => { go('terminal'); post('script:run', { name: n }); S.running = true; }, { icon: 'play', small: true }), btn('', () => post('script:remove', { name: n }), { icon: 'trash', kind: 'quiet', small: true, title: t('scripts.delete') })] }))) : h('p', { class: 'muted', style: 'padding:14px;margin:0' }, t('scripts.none'))),
        panel({ title: t('scripts.library') }, rows(...LIBRARY.map(l => row({ icon: 'layers', title: t('lib.' + l.id), sub: [h('span', null, t('lib.' + l.id + '.d')), h('code', null, l.steps.join(' ; '))], actions: [btn(t('scripts.use'), () => { name.value = t('lib.' + l.id).toLowerCase().replace(/[^a-z0-9]+/g, '-'); steps.value = l.steps.join('\n'); name.focus(); }, { small: true }), btn('', () => { go('terminal'); for (const s of l.steps) term.submit(s); }, { icon: 'play', kind: 'quiet', small: true, title: t('scripts.run') })] }))))),
      panel({ title: t('scripts.new') }, h('div', { class: 'panel-b stack sm' }, field(t('scripts.name'), name), field(t('scripts.steps'), steps)), h('div', { class: 'panel-f' }, h('span', { class: 'grow' }), btn(t('scripts.save'), () => { if (name.value.trim() && steps.value.trim()) post('script:save', { name: name.value.trim(), steps: steps.value.split(/\r?\n/).map(x => x.trim().replace(/^corral\s+/, '')).filter(Boolean) }); }, { kind: 'primary' }))));
  }

  function historyScreen() {
    if (!S.history.length) return panel({}, empty('history', t('history.none'), ''));
    return panel({}, rows(...S.history.map(r => row({ icon: 'dot', title: r.operation, sub: [h('span', null, new Date(r.at).toLocaleString(lang)), r.repo ? h('span', { class: 'mono' }, r.repo) : null] }))));
  }

  // ---- style of the organization ----------------------------------------------------------------------------------------
  function styleScreen() {
    const c = S.look;
    if (c === undefined) return panel({}, empty('palette', t('loading'), ''));
    if (!c) return panel({}, empty('palette', T('No assets pack', 'Pas de pack d’assets'), T('The style of Corral comes from the assets pack of the organization: its themes, colors, fonts and logos.', 'Le style de Corral vient du pack d’assets de l’organisation : ses thèmes, couleurs, polices et logos.'), btn(T('Create the pack', 'Créer le pack'), () => post('pack:create'), { kind: 'primary', icon: 'plus' })));
    const cur = c.current || {};
    const d = S.lookDraft ||= {
      name: cur.name || c.brand || '', themeLight: cur.theme?.light || 'light', themeDark: cur.theme?.dark || 'dark',
      accentLight: typeof cur.accent === 'string' ? cur.accent : cur.accent?.light || '', accentDark: typeof cur.accent === 'string' ? cur.accent : cur.accent?.dark || '',
      font: typeof cur.font === 'string' ? cur.font : '', logo: cur.logo || '', radius: Number.isFinite(cur.radius) ? cur.radius : 6, density: cur.density || 'comfortable',
    };
    const colorOf = ref => (!ref ? '' : ref.startsWith('token:') ? c.colors.find(x => 'token:' + x.id === ref)?.value || '' : ref);
    const themeOf = id => c.themes.find(x => x.id === id);
    const accent = mode => colorOf(mode === 'light' ? d.accentLight : d.accentDark) || themeOf(mode === 'light' ? d.themeLight : d.themeDark)?.primary || '';
    const set = (k, v) => { d[k] = v; render(); };
    const swatch = v => h('span', { class: 'swatch', style: 'background:' + (v || 'transparent') });
    const themeSelect = mode => h('div', { class: 'row' }, swatch(themeOf(mode === 'light' ? d.themeLight : d.themeDark)?.primary), h('select', { class: 'input grow', onchange: e => set(mode === 'light' ? 'themeLight' : 'themeDark', e.target.value) },
      ...c.themes.filter(x => !x.mode || x.mode === mode).map(x => h('option', { value: x.id, selected: x.id === (mode === 'light' ? d.themeLight : d.themeDark) }, x.id + (x.variant && x.variant !== 'default' ? ' · ' + x.variant : '') + (x.primary ? ' · ' + x.primary : '')))));
    const accentSelect = mode => { const key = mode === 'light' ? 'accentLight' : 'accentDark'; const value = d[key]; const custom = value && !value.startsWith('token:');
      return h('div', { class: 'row' }, swatch(accent(mode)), h('select', { class: 'input grow', onchange: async e => { let v = e.target.value; if (v === '#') { const r = await ask({ title: T('Color', 'Couleur'), fields: [{ id: 'hex', label: T('Hexadecimal color', 'Couleur hexadécimale'), value: custom ? value : '#', pattern: /^#[0-9a-f]{6}$/i, required: true, mono: true }] }); if (!r) return render(); v = r.hex; } set(key, v); } },
        h('option', { value: '', selected: !value }, T('The primary color of the theme', 'La couleur principale du thème')),
        ...c.colors.map(x => h('option', { value: 'token:' + x.id, selected: value === 'token:' + x.id }, x.id + ' · ' + x.value)),
        custom ? h('option', { value, selected: true }, value) : null,
        h('option', { value: '#' }, T('Another color…', 'Autre couleur…')))); };
    const logos = h('div', { class: 'logo-pick' },
      h('button', { class: 'logo-opt' + (!d.logo ? ' on' : ''), title: T('The symbol of Corral', 'Le symbole de Corral'), onclick: () => set('logo', '') }, ic('mark'), h('small', null, 'Corral')),
      ...c.logos.map(l => h('button', { class: 'logo-opt' + (d.logo === l.path ? ' on' : ''), title: l.path, onclick: () => set('logo', l.path) }, l.data ? h('img', { src: l.data, alt: '' }) : ic('image'), h('small', null, l.label))));
    const logoData = c.logos.find(l => l.path === d.logo)?.data;
    const preview = mode => h('div', { class: 'style-preview ' + mode, style: '--p:' + (accent(mode) || '#000091') + ';--r:' + d.radius + 'px' },
      h('div', { class: 'sp-bar' }, logoData ? h('img', { src: logoData, alt: '' }) : ic('mark'), h('div', null, h('strong', null, 'Corral'), h('small', null, d.name || c.brand || ''))),
      h('div', { class: 'sp-body', style: d.font ? 'font-family:' + (c.fonts.find(f => f.ref === d.font)?.family || 'inherit') : '' },
        h('div', { class: 'sp-title' }, T('Repositories', 'Dépôts')), h('div', { class: 'sp-row on' }, T('Selected row', 'Ligne sélectionnée')), h('div', { class: 'sp-row' }, h('a', null, T('A link', 'Un lien'))),
        h('div', { class: 'row' }, h('span', { class: 'sp-btn' }, T('Main action', 'Action principale')), h('span', { class: 'sp-btn ghost' }, T('Other', 'Autre')))));
    return h('div', { class: 'stack' },
      c.saved ? note(T('Saved in ', 'Enregistré dans ') + c.file + ' · ' + new Date(c.saved).toLocaleTimeString() + (look().style === 'corral' ? T('. The style of Corral is selected in Appearance: choose the style of the organization to see it.', '. Le style de Corral est choisi dans Apparence : choisissez le style de l’organisation pour le voir.') : ''), look().style === 'corral' ? 'warn' : 'info', look().style === 'corral' ? btn(T('Use the style of the organization', 'Utiliser le style de l’organisation'), () => post('open:style', { style: 'organization' }), { small: true }) : null) : null,
      note(T('Everything here refers to what the pack ', 'Tout ici fait référence à ce que le pack ') + c.pack + T(' already has: its themes, color tokens, fonts and logos. Saving writes corral/theme.json in the pack (commit it: the whole organization gets the same Corral).', ' contient déjà : ses thèmes, jetons de couleur, polices et logos. Enregistrer écrit corral/theme.json dans le pack (commitez-le : toute l’organisation a le même Corral).')),
      h('div', { class: 'cols' },
        panel({ title: T('Style of the organization', 'Style de l’organisation') }, h('div', { class: 'panel-b stack sm' },
          field(T('Name shown', 'Nom affiché'), h('input', { class: 'input', id: 'style-name', value: d.name, placeholder: c.brand, oninput: e => { d.name = e.target.value; } })),
          field(T('Theme of the pack, light', 'Thème du pack, clair'), themeSelect('light')),
          field(T('Theme of the pack, dark', 'Thème du pack, sombre'), themeSelect('dark')),
          field(T('Accent color, light', 'Couleur d’accent, clair'), accentSelect('light')),
          field(T('Accent color, dark', 'Couleur d’accent, sombre'), accentSelect('dark')),
          field(T('Font', 'Police'), h('select', { class: 'input', onchange: e => set('font', e.target.value) }, h('option', { value: '' }, T('The font of VS Code', 'La police de VS Code')), ...c.fonts.map(f => h('option', { value: f.ref, selected: d.font === f.ref }, f.label)))),
          field(T('Logo', 'Logo'), logos),
          field(T('Corners: ', 'Arrondis : ') + d.radius + ' px', h('input', { type: 'range', min: 0, max: 16, step: 1, value: d.radius, oninput: e => { d.radius = +e.target.value; render(); } })),
          field(T('Density', 'Densité'), segmented([{ id: 'comfortable', label: T('Comfortable', 'Confortable') }, { id: 'compact', label: T('Compact', 'Compacte') }], d.density, v => set('density', v)))),
          h('div', { class: 'panel-f' }, btn(T('Reload from the pack', 'Recharger depuis le pack'), () => { S.lookDraft = null; post('look:catalog'); }, { kind: 'quiet' }), h('span', { class: 'faint small mono ellipsis' }, c.file), h('span', { class: 'grow' }), btn(T('Save in the pack', 'Enregistrer dans le pack'), () => post('look:save', { values: { ...d, name: document.getElementById('style-name')?.value ?? d.name } }), { kind: 'primary', icon: 'check' }))),
        h('div', { class: 'stack' }, panel({ title: T('Preview', 'Aperçu') }, h('div', { class: 'panel-b stack sm' }, preview('light'), preview('dark'))))));
  }

  // ---- plugins --------------------------------------------------------------------------------------------------------
  const PLUGIN_STATE = { enabled: [T('enabled', 'activé'), 'ok'], disabled: [T('disabled', 'désactivé'), 'off'], approve: [T('files changed: to approve', 'fichiers modifiés : à approuver'), 'warn'], invalid: [T('invalid', 'invalide'), 'bad'], incompatible: [T('needs another Corral', 'demande un autre Corral'), 'bad'] };
  const PERMISSION_LABEL = { process: T('programs and terminals', 'programmes et terminaux'), network: T('network', 'réseau'), files: T('files of the workspace', 'fichiers de l’espace de travail'), corral: T('corral commands', 'commandes corral'), connectors: T('the connectors', 'les connecteurs'), vault: T('the vault, when you allow it', 'le coffre, quand vous l’autorisez'), secrets: T('its own secrets', 'ses propres secrets') };
  const CATEGORY = { forge: T('Forge', 'Forge'), storage: T('Storage', 'Stockage'), chat: T('Messages', 'Messages'), automate: T('Automation', 'Automatisation'), docs: T('Documentation', 'Documentation'), logs: T('Logs', 'Journaux'), monitoring: T('Monitoring', 'Supervision'), secrets: T('Secrets', 'Secrets'), quality: T('Quality', 'Qualité'), ci: 'CI' };
  const HOSTING = { self: T('self-hosted', 'auto-hébergé'), online: T('online', 'en ligne') };
  async function configureConnector(c) {
    // what each field is and where to find it (data/where-to-get.json: <connector>.field.<field>), and the page of the service
    const service = c.links?.[c.cfg.service || c.cfg.preset] || null;
    const hintFor = f => {
      const svc = (f.secret || /key|token|password|webhook/i.test(f.id)) ? (service || c.get) : null;
      const parts = [f.secret ? T('Kept by VS Code, never in a file. ', 'Gardé par VS Code, jamais dans un fichier. ') : null, f.help?.text || null];
      const links = [f.help?.url ? getLink(f.help, T('Where to find it', 'Où le trouver')) : null, svc?.url && svc.url !== f.help?.url ? getLink(svc, (c.cfg.service || c.cfg.preset) && service ? T('Page of ', 'Page de ') + (c.cfg.service || c.cfg.preset) : T('Where to get it', 'Où l’obtenir')) : null].filter(Boolean);
      const examples = f.id === 'preset' && S.connectors?.presets ? T('Endpoint examples: ', 'Exemples de point d’accès : ') + Object.entries(S.connectors.presets).map(([k, v]) => k + ' ' + v).join(' · ') : null;
      return h('span', { class: 'help-line' }, ...parts.filter(Boolean).map(x => h('span', null, x)), examples ? h('span', null, ' ' + examples) : null, ...links.map(l => h('span', null, ' ', l)));
    };
    const intro = h('div', { class: 'stack sm' }, h('p', { class: 'muted', style: 'margin:0' }, c.about),
      c.guide?.length ? h('ol', { class: 'guide' }, ...c.guide.map(x => h('li', null, x))) : null,
      h('div', { class: 'row' }, c.get?.url ? getLink(c.get, T('Documentation of the service', 'Documentation du service')) : null, c.url ? getLink({ url: c.url }, T('Website', 'Site')) : null));
    const r = await ask({ title: c.name, text: intro, confirm: T('Save', 'Enregistrer'), wide: true, fields: c.fields.map(f => (f.type === 'select' ? { id: f.id, label: f.label, type: 'select', value: c.cfg[f.id] ?? f.value ?? f.options[0], options: f.options, hint: hintFor(f) } : f.secret ? { id: f.id, label: f.label, type: 'password', placeholder: c.secrets[f.id] ? T('kept by VS Code (leave empty to keep it)', 'gardé par VS Code (laissez vide pour le garder)') : '', hint: hintFor(f) } : { id: f.id, label: f.label, value: c.cfg[f.id] ?? f.value ?? '', mono: /url|endpoint|bucket|key|id|room|homeserver/i.test(f.id), hint: hintFor(f), required: !!f.required })) });
    if (r) post('connector:save', { id: c.id, values: r });
  }
  async function runConnector(c, a) {
    let args = {};
    if (a.args?.length) {
      const r = await ask({ title: c.name + ' · ' + a.label, confirm: T('Send', 'Envoyer'), fields: a.args.map(x => (x.type === 'repo' ? { id: x.id, label: x.label, type: 'select', value: S.connectors?.repos?.[0] || '', options: S.connectors?.repos || [] } : { id: x.id, label: x.label, type: 'textarea', rows: 3, required: !!x.required })) });
      if (!r) return; args = r;
    }
    post('connector:run', { id: c.id, action: a.id, args });
  }
  function connectorsView() {
    const d = S.connectors;
    if (!d) return panel({}, empty('plug', t('loading'), ''));
    const groups = [...new Set(d.items.map(c => c.category))];
    return h('div', { class: 'stack' },
      note(T('Open source tools, self-hosted or online, where Corral sends documents, reports, messages and its history. The settings are in corral.connectors.json of the starter folder (to commit: the whole fleet uses the same places); passwords and tokens stay in VS Code. Plugins use them with the permission "connectors".', 'Des outils open source, auto-hébergés ou en ligne, où Corral envoie documents, rapports, messages et son historique. Les réglages sont dans corral.connectors.json du dossier de départ (à commiter : toute la flotte utilise les mêmes endroits) ; mots de passe et jetons restent dans VS Code. Les plugins s’en servent avec la permission « connecteurs ».')),
      ...groups.map(g => panel({ title: CATEGORY[g] || g }, rows(...d.items.filter(c => c.category === g).map(c => row({ icon: c.configured ? 'check' : 'plug', title: c.name,
        sub: [state(c.configured ? T('configured', 'configuré') : T('not configured', 'non configuré'), c.configured ? 'ok' : 'off'), ...c.hosting.map(x => tag(HOSTING[x])), h('span', { class: 'ellipsis' }, c.about)],
        actions: c.kind === 'forge' ? [btn(c.configured ? T('Check', 'Vérifier') : T('Connect', 'Connecter'), () => post(c.configured ? 'forge:check' : 'forge:login'), { small: true })] : [
          btn(c.configured ? T('Settings', 'Réglages') : T('Configure', 'Configurer'), () => configureConnector(c), { small: true, kind: c.configured ? '' : 'primary' }),
          c.configured ? btn(T('Test', 'Tester'), () => post('connector:run', { id: c.id, action: 'test' }), { small: true }) : null,
          c.configured && c.actions.length ? menuBtn([...c.actions.map(a => [a.label, 'upload', () => runConnector(c, a)]), 'sep', [T('Forget the settings', 'Oublier les réglages'), 'trash', () => post('connector:remove', { id: c.id }), 'danger']]) : null] }))))),
      panel({ title: T('Connected by a plugin', 'Branchés par un plugin'), sub: T('enable the plugin, then configure the tool from its commands', 'activez le plugin, puis configurez l’outil depuis ses commandes') }, rows(...d.more.map(x => {
        const p = (S.plugins?.items || []).find(y => y.id === x.plugin);
        const configure = p?.commands.find(c => c.id === 'configure');
        return row({ icon: 'globe', title: x.name, sub: [tag(CATEGORY[x.category] || x.category), ...x.hosting.map(y => tag(HOSTING[y])), p ? pluginBadge(p.name) : null, p ? state(p.state === 'enabled' ? T('enabled', 'activé') : T('to enable', 'à activer'), p.state === 'enabled' ? 'ok' : 'off') : null, h('span', { class: 'mono faint ellipsis' }, x.url)],
          actions: [p && p.state !== 'enabled' ? btn(T('Enable the plugin', 'Activer le plugin'), () => post('plugin:enable', { id: p.id }), { small: true }) : null, p && p.state === 'enabled' && configure ? btn(T('Configure', 'Configurer'), () => runPluginCommand(p, configure, x.target ? { target: x.target } : {}), { small: true, kind: 'primary' }) : null, btn('', () => post('open:url', { url: x.url }), { icon: 'external', kind: 'quiet', small: true, title: x.url })] });
      }))));
  }
  async function runPluginCommand(p, c, preset = {}) {
    let args = Object.fromEntries(Object.entries(preset).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : String(v)]));
    const open = (c.args || []).filter(a => !(a.id in args));
    if (open.length) {
      const r = await ask({ title: p.name + ' · ' + c.title, text: c.description || '', confirm: T('Run', 'Lancer'), fields: open.map(a => (a.type === 'select' ? { id: a.id, label: a.label, type: 'select', value: a.value ?? '', options: a.options.map(o => (typeof o === 'string' ? { value: o, label: o } : o)) } : { id: a.id, label: a.label, placeholder: a.placeholder || '', required: !!a.required })) });
      if (!r) return;
      args = { ...args, ...Object.fromEntries(Object.entries(r).filter(([, v]) => v !== '')) };
    }
    S.pluginResult = { id: p.id, command: c.id, running: true };
    // a small card in a corner while it runs (the screen stays usable), with the last line the plugin wrote
    (S.pending ||= new Map()).set(p.id + ':' + c.id, { id: p.id, command: c.id, title: p.name + ' · ' + c.title, line: '', started: Date.now() });
    render();
    post('plugin:run', { id: p.id, command: c.id, args });
  }
  /**
   * The buttons plugins add to a screen (`contributes.actions` with a slot): `context` gives the command what the
   * screen knows (a repository, an environment…), only the other arguments are asked.
   */
  function slotActions(name, context = {}) {
    const out = [];
    for (const p of S.plugins?.items || []) for (const a of p.actions || []) if (a.slot === name) out.push({ label: a.title, icon: a.icon || 'layers', placement: a.placement, title: p.name, pid: p.id, aid: a.id, run: () => runPluginCommand(p, a.command, context) });
    return out;
  }
  const slotButtons = (name, context, opts = {}) => slotActions(name, context).filter(a => !opts.placement || a.placement === opts.placement).map(a => { const b = btn(a.label, a.run, { icon: a.icon, small: true, title: T('From the plugin ', 'Du plugin ') + a.title, badge: a.title, kind: 'plugin', ...opts }); b.dataset.plugin = a.pid; b.dataset.pluginAction = a.aid; return b; });
  const slotMenu = (name, context, opts = {}) => slotActions(name, context).filter(a => !(opts.excludePlacement && a.placement === opts.excludePlacement)).map(a => [a.label, a.icon, a.run, '', false, a.title]);
  /** Runs what plugins put in a slot: the action when there is one, a menu at `anchor` when there are several. */
  function slotRun(name, context, anchor) {
    const list = slotActions(name, context);
    if (!list.length) return false;
    if (list.length === 1) list[0].run(); else openMenu(anchor, list.map(a => [a.label, a.icon, a.run, '', false, a.title]));
    return true;
  }

  // ---- graph view (a plugin answers { view: { kind: 'graph', nodes, edges, groups } }) -----------------------------
  /**
   * Nodes and wires, left to right: the column of a node is its longest path from the start, its row comes from its
   * group (a lane of the pipeline). Nodes are moved by dragging, the background pans, the wheel zooms; nothing is
   * written: the positions live as long as the view.
   */
  function graphLayout(g) {
    if (g.layout === 'rows') {
      // the room there is: the window, less the bars
      const flow = CorralGraph.flow(g, { folded: g.folded, hideSkipped: g.hideSkipped, width: Math.max(320, innerWidth - 64), height: Math.max(240, innerHeight - 210) });
      return { pos: flow.pos, W: CorralGraph.FLOW.W, H: CorralGraph.FLOW.H, PAD: CorralGraph.FLOW.PAD, flow };
    }
    const W = 150, H = 40, GX = 40, GY = 22, PAD = 14;
    const incoming = {}; for (const [a, b] of g.edges) (incoming[b] ||= []).push(a);
    const rank = {}; const seen = new Set();
    const rankOf = id => { if (rank[id] !== undefined) return rank[id]; if (seen.has(id)) return 0; seen.add(id); rank[id] = Math.max(-1, ...(incoming[id] || []).map(rankOf)) + 1; return rank[id]; };
    for (const n of g.nodes) rankOf(n.id);
    const groupIds = g.groups.map(x => x.id);
    let y = 0; const top = {};
    for (const gid of groupIds) {
      const members = g.nodes.filter(n => n.group === gid);
      if (!members.length) continue;
      const perRank = {}; for (const n of members) (perRank[rank[n.id]] ||= []).push(n);
      const depth = Math.max(...Object.values(perRank).map(x => x.length));
      top[gid] = y; y += depth * (H + GY) + (g.groups.find(x => x.id === gid)?.label ? PAD * 2 + 8 : GY);
    }
    const pos = {};
    const slot = {};
    // inside a group, nodes of the same column follow the order that crosses least (CorralGraph.layers)
    const ord = typeof CorralGraph !== 'undefined' && CorralGraph.layers ? CorralGraph.layers(g.nodes.map(n => n.id), g.edges, { groupOf: id => g.nodes.find(n => n.id === id)?.group }).order.flat() : g.nodes.map(n => n.id);
    const nodesInOrder = ord.map(id => g.nodes.find(n => n.id === id)).filter(Boolean);
    for (const n of nodesInOrder) {
      const r = rank[n.id]; const k = n.group + '/' + r; slot[k] = (slot[k] || 0);
      const labelled = g.groups.find(x => x.id === n.group)?.label;
      pos[n.id] = g.pos[n.id] || [r * (W + GX), (top[n.group] || 0) + (labelled ? PAD + 12 : 0) + slot[k] * (H + GY)];
      slot[k]++;
    }
    // the trigger and the end sit in the middle of the height
    const mid = Math.max(0, (y - H) / 2 - 10);
    for (const id of ['trigger', 'end']) if (pos[id] && !g.pos[id]) pos[id] = [pos[id][0], mid];
    return { pos, W, H, PAD };
  }
  /** The pages of a plugin (media/pages.js): a tab per document, or per terminal of the computer. */
  const pages = window.corralPages({ h, ic, T, btn, post, redraw: () => render(), close: () => { S.pages = null; render(); }, badge: id => pluginBadge((S.plugins?.items || []).find(x => x.id === id)?.name || id),
    async act(pv, a) {
      let more = {};
      if (a.fields?.length || a.confirm) { const r = await ask({ title: a.label, text: a.confirm || '', confirm: a.label, danger: !!a.danger, fields: a.fields || [] }); if (!r) return; more = r; }
      // what is typed is never held back by what was typed just before
      const key = callKey(a);
      if (!a.quiet && calling(pv, key)) return;
      const callId = a.quiet ? undefined : begin(pv, key);
      post('plugin:call', { id: pv.source, command: a.command, callId, args: { ...(a.args || {}), ...more } });
      if (callId) render();
    } });
  // another size of window, another way to lay the pipeline out
  let sized = null;
  addEventListener('resize', () => { clearTimeout(sized); sized = setTimeout(() => { if (S.graph?.layout === 'rows' && !S.table) { S.graph.fitted = false; render(); } }, 150); });
  // the editor of a graph view: a model sent back to its plugin (preview), written by it after a confirmation (apply)
  const clone = x => JSON.parse(JSON.stringify(x));
  // the calls of a view to its plugin run side by side: only the same action (same command, same arguments) waits for
  // its answer; the view says it is working while any call runs
  let callSeq = 0;
  const callKey = (a, ids) => a.command + ' ' + JSON.stringify({ ...(a.args || {}), ...(ids ? { ids } : {}) });
  const calling = (v, key) => !!v.calls && [...v.calls.values()].includes(key);
  function begin(v, key) { v.run = undefined; v.loading = false; const id = ++callSeq; (v.calls ||= new Map()).set(id, key); v.busy = true; return id; }
  /**
   * What follows the first look of a view (`run`): it replaces that view, unless someone acted in it since (its own answer
   * is newer). A last message without a view only says that nothing more comes. True when there was nothing to open.
   */
  function follows(m) {
    if (!m.update) return false;
    const v = m.value?.view, now = S.table?.run === m.run ? S.table : S.graph?.run === m.run ? S.graph : S.pages?.run === m.run ? S.pages : null;
    if (!now) return true;
    if (v?.kind === 'table' && now === S.table) S.table = { ...nextTable(now, v, m.id), run: m.run, loading: !!m.partial, line: v.line || '' };
    else if (v?.kind === 'graph' && now === S.graph) S.graph = { ...newGraph(v, m.id), pos: { ...(v.pos || {}) }, zoom: now.zoom, pan: now.pan, fitted: now.fitted, pick: now.pick, run: m.run, loading: !!m.partial };
    else if (v?.kind === 'pages' && now === S.pages) S.pages = { ...pages.open(v, m.id, now), run: m.run, loading: !!m.partial };
    else if (v) return false;
    else now.loading = !!m.partial;
    render();
    return true;
  }
  /**
   * A graph that follows something (`next`: { command, args, in }): its plugin is called again after `in` seconds and
   * its answer takes the place of the view, as long as the view is open. While another call of the view runs, it waits;
   * a call that failed (no network) is tried again. One timer per view shown.
   */
  function follow() {
    const n = S.graph?.next;
    if (!n?.command || n.armed) return;
    n.armed = true;
    const wait = Math.min(600, Math.max(2, Number(n.in) || 10)) * 1000;
    setTimeout(() => {
      const g = S.graph;
      n.armed = false;
      if (g?.next !== n) return; // closed, or replaced by a newer look
      if (g.calls?.size) return follow();
      const callId = begin(g, callKey(n));
      post('plugin:call', { id: g.source, command: n.command, callId, args: { repo: g.repo, ...(n.args || {}) } });
    }, wait);
  }
  function settle(v, m) { if (m.partial) return; if (m.callId && v.calls) v.calls.delete(m.callId); v.busy = !!v.calls?.size; }
  function graphCall(g, command, args = {}) {
    if (!g.editor) return;
    const callId = command === 'layout' ? undefined : begin(g, command + ' editor');
    post('plugin:call', { id: g.editor.plugin, command, callId, args: { repo: g.repo, ...args } });
    if (callId) render();
  }
  /** An action of a plugin's graph (a button of the view or of a node): its command runs, its answer redraws the view. */
  async function graphAction(g, a) {
    const key = callKey(a);
    if (calling(g, key)) return;
    // fields: what the action asks first (a channel, a kind of version...), sent with its arguments
    let more = {};
    if (a.fields?.length) {
      const r = await ask({ title: a.label, text: a.confirm || '', confirm: a.label, fields: a.fields.map(f => ({ ...f, pattern: typeof f.pattern === 'string' ? safeRegex(f.pattern) : undefined, options: f.options?.map(o => (typeof o === 'object' ? o : { value: o, label: o })) })) });
      if (!r) return;
      more = r;
    } else if (a.confirm && !await ask({ title: a.label, text: a.confirm, confirm: a.label })) return;
    g.line = null;
    const callId = begin(g, key); render();
    post('plugin:call', { id: g.source || g.editor?.plugin, command: a.command, callId, args: { repo: g.repo, ...(a.args || {}), ...more } });
  }
  function graphChange(g, fn, focus) {
    if (!g.model) return;
    const next = clone(g.model);
    if (fn(next) === false) return;
    (g.undo ||= []).push(g.model);
    g.model = next;
    if (focus !== undefined) g.pick = focus;
    graphCall(g, 'preview', { model: JSON.stringify(next) });
  }
  const ownSteps = (model, at, own = at.own) => (own === 'lane' && at.lane ? ((model.stages[at.stage].lanes[at.lane] ||= { steps: {} }).steps) : model.stages[at.stage].steps);
  const STEP_MODES = ['run', 'script', 'use', 'skip'];
  function graphStepPanel(g, n) {
    const at = n.at;
    const model = g.model;
    const stage = model?.stages?.[at.stage];
    const cur = clone((at.own === 'lane' ? stage?.lanes?.[at.lane]?.steps : stage?.steps)?.[at.step] || {});
    const meta = (g.steps || []).find(x => x.id === at.step) || {};
    const mode0 = STEP_MODES.find(m => cur[m] !== undefined) || 'run';
    const box = h('div', { class: 'stack sm' });
    const draw = mode => {
      const libs = (g.libs || []).filter(l => l.step === at.step);
      const others = (g.libs || []).filter(l => l.step !== at.step);
      const useId = String(cur.use || '').replace(/^ci\/lib\//, '') || (meta.proposeUse || '').replace(/^ci\/lib\//, '') || libs[0]?.id || '';
      const lib = (g.libs || []).find(l => l.id === useId);
      const fields = [];
      const input = (id, value, opts = {}) => { const el = h(opts.area ? 'textarea' : 'input', { class: 'input' + (opts.mono !== false ? ' mono' : ''), id: 'gv-' + id, placeholder: opts.placeholder || '', rows: opts.area ? 3 : undefined, spellcheck: 'false' }); el.value = value ?? ''; return el; };
      if (mode === 'run') fields.push(field(T('Command', 'Commande'), input('run', cur.run, { area: true, placeholder: 'npm test' })));
      if (mode === 'script') fields.push(field(T('Script of the repository', 'Script du dépôt'), input('script', cur.script, { placeholder: 'ci/scripts/check.sh' })), field(T('Arguments', 'Arguments'), input('args', cur.args)));
      if (mode === 'skip') fields.push(field(T('Why the step does not apply', 'Pourquoi l’étape ne s’applique pas'), input('skip', cur.skip, { mono: false, placeholder: T('no tests yet', 'pas encore de tests') })));
      if (mode === 'use') {
        const sel = h('select', { class: 'input', id: 'gv-use', onchange: e => { cur.use = 'ci/lib/' + e.target.value; cur.with = {}; draw('use'); } },
          ...libs.map(l => h('option', { value: l.id, selected: l.id === useId }, l.id + ' · ' + l.title)),
          others.length ? h('optgroup', { label: T('Other sub-workflows', 'Autres sous-workflows') }, ...others.map(l => h('option', { value: l.id, selected: l.id === useId }, l.id + ' · ' + l.title))) : null);
        fields.push(field(T('Sub-workflow of the registry', 'Sous-workflow du registre'), sel, lib ? lib.description : ''));
        if (lib) {
          const ins = Object.entries(lib.inputs || {});
          if (ins.length) fields.push(h('div', { class: 'gv-inputs' }, h('div', { class: 'small strong' }, T('Inputs', 'Entrées')), ...ins.map(([k, d]) => field(k, input('with-' + k, cur.with?.[k] ?? '', { placeholder: lib.example?.[k] || '' }), d))));
          if (lib.needs) fields.push(h('div', { class: 'small muted' }, h('span', { class: 'strong' }, T('Needs: ', 'Il faut : ')), lib.needs));
        }
      }
      const blocking = h('input', { type: 'checkbox', id: 'gv-blocking', checked: (cur.blocking ?? meta.blocking ?? true) !== false });
      const fix = (mode === 'run' || mode === 'script') && meta.stage === 'verify' && at.step !== 'install' ? field(T('Repair command (optional)', 'Commande de réparation (facultatif)'), input('fix', cur.fix, { placeholder: 'npm run lint -- --fix' })) : null;
      const laneOnly = at.lane ? h('label', { class: 'row small' }, h('input', { type: 'checkbox', id: 'gv-lane', checked: at.own === 'lane' }), T('Only for the lane ', 'Seulement pour la voie ') + at.lane) : null;
      box.replaceChildren(
        field(T('How it runs', 'Comment elle s’exécute'), h('select', { class: 'input', id: 'gv-mode', onchange: e => draw(e.target.value) }, ...STEP_MODES.map(m => h('option', { value: m, selected: m === mode }, { run: T('a command', 'une commande'), script: T('a script of the repository', 'un script du dépôt'), use: T('a sub-workflow (ci/lib)', 'un sous-workflow (ci/lib)'), skip: T('skipped', 'sautée') }[m])))),
        ...fields, fix,
        mode !== 'skip' && at.step !== 'deliver' ? h('label', { class: 'row small' }, blocking, T('Blocks the pipeline when it fails', 'Bloque le pipeline en cas d’échec')) : null,
        laneOnly,
        h('div', { class: 'row' },
          btn(T('Apply', 'Appliquer'), () => {
            const val = id => document.getElementById('gv-' + id)?.value?.trim() ?? '';
            const step = {};
            if (mode === 'run') step.run = val('run');
            if (mode === 'script') { step.script = val('script'); if (val('args')) step.args = val('args'); }
            if (mode === 'skip') step.skip = val('skip') || T('does not apply', 'ne s’applique pas');
            if (mode === 'use') { step.use = 'ci/lib/' + val('use'); const w = Object.fromEntries(Object.keys(lib?.inputs || {}).map(k => [k, val('with-' + k)]).filter(([, v]) => v)); if (Object.keys(w).length) step.with = w; }
            if (fix && val('fix')) step.fix = val('fix');
            if (mode !== 'skip' && at.step !== 'deliver' && document.getElementById('gv-blocking') && !document.getElementById('gv-blocking').checked) step.blocking = false;
            if (cur.env && mode !== 'skip') step.env = cur.env;
            const own = at.lane && document.getElementById('gv-lane')?.checked ? 'lane' : 'stage';
            graphChange(g, m => { if (own !== at.own) delete ownSteps(m, at, at.own)[at.step]; ownSteps(m, at, own)[at.step] = step; });
          }, { icon: 'check', kind: 'primary', small: true }),
          h('span', { class: 'grow' }),
          btn(at.step === 'deliver' ? T('Deliver nothing', 'Ne rien livrer') : T('Remove the step', 'Retirer l’étape'), () => graphChange(g, m => { const st = ownSteps(m, at); if (at.step === 'deliver') st.deliver = { skip: T('nothing to deliver', 'rien à livrer') }; else delete st[at.step]; }, at.step === 'deliver' ? g.pick : null), { icon: 'trash', kind: 'danger', small: true })));
    };
    draw(mode0);
    return box;
  }
  function graphGroupPanel(g, gr) {
    const at = gr.at;
    const model = g.model;
    const stage = model.stages[at.stage];
    const area = at.area || 'lane';
    const present = new Set(Object.keys({ ...stage.steps, ...(at.lane ? stage.lanes?.[at.lane]?.steps : {}) }));
    const choices = (g.steps || []).filter(x => !present.has(x.id) && (area === 'security' ? x.stage === 'security' : ['docs', 'train'].includes(area) ? x.id === area : at.stage === 0 && !at.lane ? x.stage !== 'deliver' || !present.has('deliver') : x.stage === 'verify' || x.id === 'deliver'));
    const pickStep = h('select', { class: 'input', id: 'gv-add' }, ...choices.map(x => h('option', { value: x.id }, x.id + ' · ' + x.label)));
    const lanes = stage.lanes ? Object.keys(stage.lanes) : [];
    return h('div', { class: 'stack sm' },
      choices.length ? field(T('Add a step', 'Ajouter une étape'), pickStep) : h('p', { class: 'small muted' }, T('Every step of this kind is there.', 'Toutes les étapes de ce type sont là.')),
      choices.length ? btn(T('Add', 'Ajouter'), () => {
        const id = pickStep.value; const meta = g.steps.find(x => x.id === id) || {};
        const lib = (g.libs || []).find(l => l.step === id);
        const step = meta.proposeUse || lib ? { use: meta.proposeUse || 'ci/lib/' + lib.id } : { run: '' };
        const own = at.lane && (meta.stage === 'verify' || id === 'deliver') ? 'lane' : 'stage';
        const prefix = ['security', 'docs', 'train'].includes(meta.stage) ? meta.stage + '/' : gr.id + '/';
        graphChange(g, m => { ownSteps(m, { ...at, own }, own)[id] = step; }, prefix + id);
      }, { icon: 'plus', small: true, kind: 'primary' }) : null,
      area === 'lane' ? h('div', { class: 'stack sm' },
        h('div', { class: 'small strong' }, T('Track ', 'Piste ') + stage.name + (at.lane ? ' · ' + T('lane ', 'voie ') + at.lane : '')),
        h('div', { class: 'row' },
          !lanes.length ? btn(T('Split into parallel lanes', 'Diviser en voies parallèles'), async () => {
            const r = await ask({ title: T('Parallel lanes of ', 'Voies parallèles de ') + stage.name, text: T('The steps of the track stay shared; each lane can then have its own steps and delivery.', 'Les étapes de la piste restent partagées ; chaque voie peut ensuite avoir ses propres étapes et sa livraison.'), fields: [{ id: 'a', label: T('First lane', 'Première voie'), value: 'ios', required: true, pattern: /^[a-z][a-z0-9-]{0,20}$/ }, { id: 'b', label: T('Second lane', 'Seconde voie'), value: 'android', required: true, pattern: /^[a-z][a-z0-9-]{0,20}$/ }], confirm: T('Split', 'Diviser') });
            if (r && r.a !== r.b) graphChange(g, m => { m.stages[at.stage].lanes = { [r.a]: { steps: {} }, [r.b]: { steps: {} } }; });
          }, { icon: 'flow', small: true }) : btn(T('Add a lane', 'Ajouter une voie'), async () => {
            const r = await ask({ title: T('New lane', 'Nouvelle voie'), fields: [{ id: 'a', label: T('Name', 'Nom'), required: true, pattern: /^[a-z][a-z0-9-]{0,20}$/ }], confirm: T('Add', 'Ajouter') });
            if (r && !lanes.includes(r.a)) graphChange(g, m => { m.stages[at.stage].lanes[r.a] = { steps: {} }; });
          }, { icon: 'plus', small: true, disabled: lanes.length >= 6 }),
          at.lane ? btn(T('Remove the lane', 'Retirer la voie'), () => graphChange(g, m => { const st = m.stages[at.stage]; delete st.lanes[at.lane]; const rest = Object.keys(st.lanes); if (rest.length === 1) { Object.assign(st.steps, st.lanes[rest[0]].steps); delete st.lanes; } }, null), { icon: 'trash', small: true, kind: 'danger' }) : null,
          at.stage > 0 && !at.lane ? btn(T('Remove the track', 'Retirer la piste'), () => graphChange(g, m => { m.stages.splice(at.stage, 1); }, null), { icon: 'trash', small: true, kind: 'danger' }) : null)) : null);
  }
  /**
   * The graph view of a plugin. What is looked at is one thing at a time (g.pick a node, g.pickGroup a frame, g.pickWire
   * a link, g.zone a kind of step, g.q a search): it is lit with what it touches, the rest fades, and F brings it close.
   * `layout: 'rows'` (a pipeline) is laid out by CorralGraph.flow: jobs linked to jobs, no wire over another, jobs that
   * fold, skipped steps that hide. The other layouts keep the places given by their plugin.
   */
  function graphView(g) {
    const NS = 'http://www.w3.org/2000/svg';
    const el = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(k, v); for (const c of kids.flat()) if (c !== null && c !== undefined) e.append(typeof c === 'string' ? document.createTextNode(c) : c); return e; };
    const L = graphLayout(g);
    const { W, H, PAD, flow } = L;
    const P = L.pos;
    const WORDS = { security: T('security', 'sécurité'), checks: T('checks', 'contrôles'), documentation: 'documentation', delivery: T('delivery', 'livraison'), released: T('released', 'publiée'), 'push · pull request · tag': 'push · PR · tag' };
    const say = x => WORDS[x] || String(x).split(' · ').map(w => WORDS[w] || w).join(' · ');
    const STAGE = { verify: T('check', 'contrôle'), security: T('security', 'sécurité'), deliver: T('delivery', 'livraison'), docs: 'docs' };
    const editable = !!(g.editor && g.model);
    const byId = Object.fromEntries(g.nodes.map(n => [n.id, n]));
    // the cards on screen: the steps, and one card for a folded job
    const cards = [...g.nodes.filter(n => P[n.id]), ...Object.entries(flow?.cards || {}).map(([id, c]) => ({ id, label: c.count + T(' steps', ' étapes'), sub: c.sub, group: c.job, kind: 'fold', fold: c.job }))];
    const cardOf = Object.fromEntries(cards.map(n => [n.id, n]));
    const groupBoxes = el('g'), wires = el('g'), nodesG = el('g');
    let boxes = [], links = [];
    const stagesOf = id => new Set(g.nodes.filter(n => n.group === id).map(n => n.stage || 'verify'));
    const drawGroups = () => {
      boxes = [];
      const frame = (x, x0, y0, w, hh, job) => {
        boxes.push({ id: x.id, x0, y0, x1: x0 + w, y1: y0 + hh, at: x.at });
        const fold = job && job.count > 1 ? el('g', { class: 'gv-fold', 'data-fold': x.id, transform: `translate(${x0 + w - 20},${y0 + 5})` }, el('rect', { width: 14, height: 14, rx: 3 }), el('path', { d: job.folded ? 'M7,4 V10 M4,7 H10' : 'M4,7 H10' }), el('title', {}, job.folded ? T('Unfold', 'Déplier') : T('Fold', 'Replier'))) : null;
        // too long for its frame: the end of a name tells jobs apart, so the start goes
        const max = Math.floor((w - 20 - (fold ? 22 : 0) - (editable && x.at ? 14 : 0)) / 6.1), text = say(x.label);
        return el('g', { class: 'gv-group' + (g.dropGroup === x.id ? ' drop' : ''), 'data-group': x.id }, el('rect', { x: x0, y: y0, width: w, height: hh, rx: 8 }),
          el('text', { x: x0 + 10, y: y0 + 16 }, (text.length > max ? '…' + text.slice(text.length - max + 1).replace(/^[^ ]* · /, '') : text) + (editable && x.at ? '  +' : '')), fold, el('title', {}, text + (job?.hidden ? ' · ' + job.hidden + T(' skipped, hidden', ' ignorée(s), cachée(s)') : '')));
      };
      groupBoxes.replaceChildren(...(flow ? flow.jobs.filter(j => j.frame).map(j => frame(g.groups.find(x => x.id === j.id), j.x, j.y, j.w, j.h, j))
        : g.groups.filter(x => x.label).map(x => {
          const ns = g.nodes.filter(n => n.group === x.id); if (!ns.length) return null;
          const xs = ns.map(n => P[n.id][0]), ys = ns.map(n => P[n.id][1]);
          const x0 = Math.min(...xs) - PAD, y0 = Math.min(...ys) - PAD - 12;
          return frame(x, x0, y0, Math.max(...xs) + W + PAD - x0, Math.max(...ys) + H + PAD - y0);
        })).filter(Boolean));
    };
    /** Every wire: { id, from, to, d }. In a pipeline the ends of a link are jobs; elsewhere they are nodes. */
    const wireList = () => {
      if (flow) return flow.wires;
      const list = g.edges.filter(([a, b]) => P[a] && P[b]);
      const off = CorralGraph.ports(list, id => P[id][1], H);
      const all = g.nodes.filter(n => P[n.id]).map(n => [n.id, [P[n.id][0], P[n.id][1], P[n.id][0] + W, P[n.id][1] + H]]);
      const still = Object.keys(g.pos).every(id => !g.base?.[id] || g.pos[id] === g.base[id]); // a node moved: the reserved slots no longer hold
      let lane = 0;
      return list.map(([a, b], i) => {
        const [dy1, dy2] = off.get(i);
        const x1 = P[a][0] + W, y1 = P[a][1] + H / 2 + dy1, x2 = P[b][0], y2 = P[b][1] + H / 2 + dy2;
        const via = still ? g.via?.[a + '>' + b] : null;
        const d = via?.length ? CorralGraph.through(x1, y1, via, x2, y2) : CorralGraph.route(x1, y1, x2, y2, all.filter(([id]) => id !== a && id !== b).map(([, bx]) => bx), lane);
        if (!via?.length && d.includes('Q')) lane = (lane + 1) % 5;
        return { id: a + '>' + b, from: a, to: b, d };
      });
    };
    // an arrow at the end of every wire: the flow reads in the direction it runs; a wide unseen line under it to catch the pointer
    const nameOf = id => say(g.groups.find(x => x.id === id)?.label || cardOf[id]?.label || flow?.jobs.find(j => j.id === id)?.members.map(m => byId[m]?.label)[0] || id);
    const drawWires = () => {
      links = wireList();
      wires.replaceChildren(...links.map(w => el('g', { class: 'gv-link', 'data-wire': w.id }, el('path', { d: w.d, class: 'gv-wire', 'marker-end': 'url(#gv-arrow)' }), el('path', { d: w.d, class: 'gv-hit' }), el('title', {}, nameOf(w.from) + ' → ' + nameOf(w.to)))));
    };
    const NODE_STATES = { ok: T('done', 'terminé'), run: T('running', 'en cours'), wait: T('waiting', 'en attente'), bad: T('failed', 'échec') };
    /** The state of a card, on its corner: a green check, a turning arc, two bars, a cross (never the colour alone). */
    const stateBadge = (st, w) => (NODE_STATES[st] ? el('g', { class: 'gv-state ' + st, transform: `translate(${w - 4},4)`, role: 'img', 'aria-label': NODE_STATES[st] },
      el('circle', { r: 9 }),
      el('path', { d: { ok: 'M-4,0.5 L-1.2,3.4 L4.2,-3', run: 'M0,-4.5 A4.5,4.5 0 1 1 -4.5,0', wait: 'M-2,-3.4 V3.4 M2,-3.4 V3.4', bad: 'M-3,-3 L3,3 M3,-3 L-3,3' }[st] })) : null);
    const nodeEls = {};
    for (const n of cards) {
      const round = n.kind === 'trigger' || n.kind === 'end';
      const label0 = say(String(n.label)); const label = label0.length > 20 ? label0.slice(0, 19) + '…' : label0;
      const sub = n.sub ? (n.sub.length > 22 ? n.sub.slice(0, 21) + '…' : n.sub) : '';
      const ge = el('g', { class: 'gv-node ' + (n.kind || 'step') + (NODE_STATES[n.state] ? ' is-' + n.state : ''), transform: `translate(${P[n.id][0]},${P[n.id][1]})`, 'data-id': n.id },
        el('rect', { width: W, height: H, rx: round ? H / 2 : 6 }),
        n.kind === 'step' || n.kind === 'skip' ? el('circle', { class: 'gv-stage ' + (n.stage || 'verify'), cx: 14, cy: H / 2, r: 4 }) : null,
        el('text', { x: round ? W / 2 : n.fold ? 12 : 26, y: sub ? 17 : H / 2 + 4, 'text-anchor': round ? 'middle' : 'start', class: 'gv-label' }, label),
        sub ? el('text', { x: n.fold ? 12 : 26, y: 31, class: 'gv-sub' }, sub) : null,
        n.at?.own === 'lane' ? el('text', { x: W - 8, y: 14, 'text-anchor': 'end', class: 'gv-sub' }, '◆') : null,
        stateBadge(n.state, W),
        !flow && n.id !== 'trigger' ? el('circle', { class: 'gv-port', cx: 0, cy: H / 2, r: 4 }) : null,
        !flow && n.id !== 'end' ? el('circle', { class: 'gv-port', cx: W, cy: H / 2, r: 4 }) : null,
        el('title', {}, [label0, n.detail?.what, n.detail?.how].filter((x, i, l) => x && l.indexOf(x) === i).join('\n') || n.label));
      nodeEls[n.id] = ge;
      nodesG.append(ge);
    }
    drawGroups(); drawWires();
    // ---- what is looked at ---------------------------------------------------------------------------------------------
    const jobOf = id => cardOf[id]?.group;
    const endsOf = id => (flow && cardOf[id] ? [id, jobOf(id)] : [id]); // a step is linked by its own wires and by those of its job
    const found = n => { const q = (g.q || '').trim().toLowerCase(); const hay = x => [x.label, x.sub, x.detail?.what, x.detail?.how, g.groups.find(y => y.id === x.group)?.label].filter(Boolean).join('\n').toLowerCase(); return !!q && (n.fold ? g.nodes.some(x => x.group === n.fold && hay(x).includes(q)) : hay(n).includes(q)); };
    /** What to light for a target: { nodes, groups, wires }: the thing itself and what it touches. */
    const lightOf = ({ node, group, wire, zone, q }) => {
      const res = { nodes: new Set(), groups: new Set(), wires: new Set() };
      const whole = id => { res.groups.add(id); cards.filter(n => n.group === id).forEach(n => res.nodes.add(n.id)); };
      const end = id => { if (cardOf[id]) { res.nodes.add(id); res.groups.add(jobOf(id)); } else whole(id); };
      if (wire) for (const w of links) if (wire.includes(w.id)) { res.wires.add(w.id); end(w.from); end(w.to); }
      if (group) { whole(group); const mine = new Set(cards.filter(n => n.group === group).map(n => n.id)); for (const w of links) if ([w.from, w.to].some(x => x === group || mine.has(x))) { res.wires.add(w.id); if (w.kind !== 'step') { end(w.from); end(w.to); } } }
      if (node && cardOf[node]) {
        const own = links.filter(w => w.from === node || w.to === node);
        const job = flow ? flow.jobs.find(j => j.id === jobOf(node)) : null;
        // the first and the last step of a job are where its links to the others come in and go out
        const outer = job ? links.filter(w => (w.to === job.id && job.steps[0] === node) || (w.from === job.id && job.steps[job.steps.length - 1] === node)) : [];
        res.nodes.add(node); res.groups.add(jobOf(node));
        for (const w of [...own, ...outer]) { res.wires.add(w.id); for (const x of [w.from, w.to]) if (x !== job?.id) end(x); }
      }
      if (zone) for (const n of cards) if (n.fold ? stagesOf(n.fold).has(zone) : n.kind !== 'trigger' && n.kind !== 'end' && (n.stage || 'verify') === zone) { res.nodes.add(n.id); res.groups.add(n.group); }
      if (zone) for (const w of links) if ([w.from, w.to].every(x => res.nodes.has(x) || res.groups.has(x))) res.wires.add(w.id);
      if (q) for (const n of cards) if (found(n)) { res.nodes.add(n.id); res.groups.add(n.group); }
      return res;
    };
    const target = () => (g.pickWire ? { wire: g.pickWire } : g.pick ? { node: g.pick } : g.pickGroup ? { group: g.pickGroup } : (g.q || '').trim() ? { q: true } : g.zone ? { zone: g.zone } : null);
    const light = (tg, soft) => {
      const on = tg ? lightOf(tg) : null;
      svg.classList.toggle('lit', !!on && !soft);
      const main = tg?.node || tg?.group || null;
      for (const [id, e] of Object.entries(nodeEls)) { e.classList.toggle('dim', !!on && !soft && !on.nodes.has(id)); e.classList.toggle('on', id === main || (!!tg?.q && on.nodes.has(id))); e.classList.toggle('near', !!on && id !== main && on.nodes.has(id)); }
      for (const e of groupBoxes.children) { const id = e.getAttribute('data-group'); e.classList.toggle('dim', !!on && !soft && !on.groups.has(id)); e.classList.toggle('on', id === main); }
      for (const e of [...wires.children]) { const lit = !!on?.wires.has(e.getAttribute('data-wire')); e.classList.toggle('dim', !!on && !soft && !lit); e.classList.toggle('on', lit); e.firstChild.setAttribute('marker-end', lit ? 'url(#gv-arrow-on)' : 'url(#gv-arrow)'); if (lit && !soft) wires.append(e); }
    };
    // ---- the camera ----------------------------------------------------------------------------------------------------
    const scene = el('g', { transform: `translate(${g.pan[0]},${g.pan[1]}) scale(${g.zoom})` }, groupBoxes, wires, nodesG);
    const svg = el('svg', { class: 'gv-svg', width: '100%', height: '100%', tabindex: '0', role: 'img', 'aria-label': g.title }, el('defs', {}, ...['gv-arrow', 'gv-arrow-on'].map(id => el('marker', { id, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: 'auto-start-reverse', markerUnits: 'userSpaceOnUse' }, el('path', { d: 'M0,1 L9,5 L0,9 z', class: id }))), el('pattern', { id: 'gv-dots', width: 16, height: 16, patternUnits: 'userSpaceOnUse' }, el('circle', { cx: 1, cy: 1, r: 1, class: 'gv-dot' }))), el('rect', { width: '100%', height: '100%', fill: 'url(#gv-dots)', class: 'gv-bg' }), scene);
    const boundsOf = (ids, groups) => { const r = [...cards.filter(n => !ids || ids.has(n.id)).map(n => [...P[n.id], P[n.id][0] + W, P[n.id][1] + H]), ...boxes.filter(b => !groups || groups.has(b.id)).map(b => [b.x0, b.y0, b.x1, b.y1])]; return r.length ? [Math.min(...r.map(x => x[0])), Math.min(...r.map(x => x[1])), Math.max(...r.map(x => x[2])), Math.max(...r.map(x => x[3]))] : null; };
    const reached = (flow?.wires || []).flatMap(w => w.points);
    const all = boundsOf();
    if (all) for (const [x, y] of reached) { all[0] = Math.min(all[0], x); all[1] = Math.min(all[1], y); all[2] = Math.max(all[2], x); all[3] = Math.max(all[3], y); }
    const MAP = 170, mapScale = all ? Math.min(MAP / (all[2] - all[0] + 60), 110 / (all[3] - all[1] + 60)) : 1;
    const eye = el('rect', { class: 'gv-eye', rx: 2 });
    const map = all ? el('svg', { class: 'gv-map', width: (all[2] - all[0] + 60) * mapScale, height: (all[3] - all[1] + 60) * mapScale, viewBox: `${all[0] - 30} ${all[1] - 30} ${all[2] - all[0] + 60} ${all[3] - all[1] + 60}`, 'aria-hidden': 'true' }, ...boxes.map(b => el('rect', { class: 'gv-map-box', x: b.x0, y: b.y0, width: b.x1 - b.x0, height: b.y1 - b.y0, rx: 8 })), ...cards.map(n => el('rect', { class: 'gv-map-node ' + (n.stage || ''), x: P[n.id][0], y: P[n.id][1], width: W, height: H, rx: 6 })), eye) : null;
    const apply = () => {
      scene.setAttribute('transform', `translate(${g.pan[0]},${g.pan[1]}) scale(${g.zoom})`);
      const r = svg.getBoundingClientRect();
      if (!map || !r.width) return;
      const [x0, y0, x1, y1] = [-g.pan[0] / g.zoom, -g.pan[1] / g.zoom, (r.width - g.pan[0]) / g.zoom, (r.height - g.pan[1]) / g.zoom];
      for (const [k, v] of Object.entries({ x: x0, y: y0, width: x1 - x0, height: y1 - y0, 'stroke-width': 2 / mapScale })) eye.setAttribute(k, v);
      // everything is on screen: the small map says nothing more
      map.classList.toggle('off', x0 <= all[0] && y0 <= all[1] && x1 >= all[2] && y1 >= all[3]);
    };
    const look = (b, max = 1.25, pad = 32) => { const r = svg.getBoundingClientRect(); if (!b || !r.width) return; const w = b[2] - b[0], hh = b[3] - b[1]; g.zoom = Math.min(max, Math.max(0.2, Math.min((r.width - pad * 2) / w, (r.height - pad * 2) / hh))); g.pan = [(r.width - w * g.zoom) / 2 - b[0] * g.zoom, (r.height - hh * g.zoom) / 2 - b[1] * g.zoom]; apply(); };
    const fit = () => look(all, 1.25, 24);
    const focus = () => { const tg = target(); if (!tg) return fit(); const on = lightOf(tg); look(boundsOf(on.nodes, tg.node ? new Set() : on.groups) || boundsOf(), 1.6, 60); };
    const zoomBy = (k, mx, my) => { const r = svg.getBoundingClientRect(); mx ??= r.width / 2; my ??= r.height / 2; const z = Math.min(2.5, Math.max(0.2, g.zoom * k)); g.pan = [mx - (mx - g.pan[0]) * z / g.zoom, my - (my - g.pan[1]) * z / g.zoom]; g.zoom = z; apply(); };
    /** Moves just enough for something to be seen (chosen from the panel or the keyboard, or covered by the panel). */
    const reveal = b => { const r = svg.getBoundingClientRect(); if (!b || !r.width) return; const m = 24; if ((b[2] - b[0]) * g.zoom > r.width - m * 2 || (b[3] - b[1]) * g.zoom > r.height - m * 2) return look(b, g.zoom, m); const [x0, y0, x1, y1] = [b[0] * g.zoom + g.pan[0], b[1] * g.zoom + g.pan[1], b[2] * g.zoom + g.pan[0], b[3] * g.zoom + g.pan[1]]; const dx = x0 < m ? m - x0 : x1 > r.width - m ? Math.max(r.width - m - x1, m - x0) : 0, dy = y0 < m ? m - y0 : y1 > r.height - m ? Math.max(r.height - m - y1, m - y0) : 0; if (dx || dy) { g.pan = [g.pan[0] + dx, g.pan[1] + dy]; } apply(); };
    const boundsOfTarget = () => (g.pick ? boundsOf(new Set([g.pick]), new Set()) : g.pickGroup ? boundsOf(new Set(), new Set([g.pickGroup])) : g.pickWire ? (on => boundsOf(on.nodes, on.groups))(lightOf({ wire: g.pickWire })) : null);
    const choose = (kind, id) => { g.pick = kind === 'node' ? id : null; g.pickGroup = kind === 'group' ? id : null; g.pickWire = kind === 'wire' ? id : null; if (kind) { g.zone = null; g.q = ''; } g.keys = true; render(); };
    /** A step inside a folded job opens it first. */
    const goTo = id => { if (byId[id] && !P[id]) { g.folded?.delete(byId[id].group); if (flow && byId[id].kind === 'skip') g.hideSkipped = false; } choose(byId[id] || cardOf[id] ? 'node' : 'group', id); };
    const setFold = (id, on) => { g.folded = new Set(g.folded || []); on ? g.folded.add(id) : g.folded.delete(id); if (cardOf[g.pick]?.group === id) g.pick = null; g.pickWire = null; g.fitted = false; render(); };
    const zone = id => { g.zone = g.zone === id ? null : id; g.pick = g.pickGroup = g.pickWire = null; g.q = ''; g.focusNext = true; render(); };
    // ---- pointer and keys ----------------------------------------------------------------------------------------------
    const movable = n => editable && n?.at && n.kind !== 'trigger' && n.kind !== 'end' && n.at.step !== 'deliver' && n.stage === 'verify';
    const dropTarget = (n, id) => { const [cx, cy] = [P[id][0] + W / 2, P[id][1] + H / 2]; return boxes.find(b => b.at && !b.at.area && b.id !== n.group && cx >= b.x0 && cx <= b.x1 && cy >= b.y0 && cy <= b.y1) || null; };
    /** The links under the pointer: the closest one, or all those that share the line there. */
    const linksAt = e => {
      const near = [...new Set(document.elementsFromPoint(e.clientX, e.clientY).map(x => x.closest?.('.gv-link')?.getAttribute('data-wire')).filter(Boolean))];
      if (!near.length || !flow) return near.slice(0, 1);
      const r = svg.getBoundingClientRect(), x = (e.clientX - r.left - g.pan[0]) / g.zoom, y = (e.clientY - r.top - g.pan[1]) / g.zoom;
      const far = w => Math.min(...w.points.slice(1).map((b, i) => { const a = w.points[i], cx = Math.min(Math.max(x, Math.min(a[0], b[0])), Math.max(a[0], b[0])), cy = Math.min(Math.max(y, Math.min(a[1], b[1])), Math.max(a[1], b[1])); return Math.hypot(x - cx, y - cy); }));
      const l = near.map(id => links.find(w => w.id === id)).map(w => [w.id, far(w)]), min = Math.min(...l.map(q => q[1]));
      return l.filter(q => q[1] <= min + 1).map(q => q[0]).sort();
    };
    const under = e => { const c = s => e.target.closest?.(s); const n = c('.gv-node'), f = c('.gv-fold'), w = c('.gv-link'), gr = c('.gv-group'); return n ? { node: n.getAttribute('data-id') } : f ? { fold: f.getAttribute('data-fold') } : w ? { wire: linksAt(e) } : gr ? { group: gr.getAttribute('data-group') } : {}; };
    let drag = null, saveTimer = null;
    svg.addEventListener('pointerdown', e => {
      const on = under(e), n = cardOf[on.node];
      // in a pipeline the places are computed: only a step that can change job is dragged
      const id = n && (!flow || movable(n)) ? on.node : null;
      drag = { x: e.clientX, y: e.clientY, id, on, moved: false, start: id ? [...P[id]] : [...g.pan] };
      svg.setPointerCapture(e.pointerId);
    });
    svg.addEventListener('pointermove', e => {
      if (!drag) { if (!target()) { const on = under(e); light(on.node ? { node: on.node } : on.wire?.length ? { wire: on.wire } : null, true); } return; }
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (!drag.moved) return;
      if (drag.id) {
        P[drag.id] = [drag.start[0] + dx / g.zoom, drag.start[1] + dy / g.zoom]; if (!flow) g.pos[drag.id] = P[drag.id];
        nodesG.append(nodeEls[drag.id]);
        nodeEls[drag.id].setAttribute('transform', `translate(${P[drag.id][0]},${P[drag.id][1]})`);
        const n = byId[drag.id];
        g.dropGroup = (movable(n) ? dropTarget(n, drag.id) : null)?.id || null;
        if (!flow) drawWires(); drawGroups(); light(target());
      } else { g.pan = [drag.start[0] + dx, drag.start[1] + dy]; apply(); }
    });
    svg.addEventListener('pointerleave', () => { if (!drag && !target()) light(null, true); });
    svg.addEventListener('pointerup', () => {
      if (!drag) return;
      const d = drag; drag = null;
      if (!d.moved) {
        if (d.on.fold) return setFold(d.on.fold, !g.folded?.has(d.on.fold));
        if (cardOf[d.on.node]?.fold) return setFold(cardOf[d.on.node].fold, false);
        if (d.on.node) return choose(g.pick !== d.on.node ? 'node' : null, d.on.node);
        if (d.on.wire?.length) return choose(String(g.pickWire) !== String(d.on.wire) ? 'wire' : null, d.on.wire);
        if (d.on.group) return choose(g.pickGroup !== d.on.group ? 'group' : null, d.on.group);
        if (target()) { g.zone = null; g.q = ''; choose(null); }
        return;
      }
      if (d.id) {
        const n = byId[d.id];
        const to = movable(n) ? dropTarget(n, d.id) : null;
        g.dropGroup = null;
        if (to) {
          delete g.pos[d.id];
          const id = n.at.step;
          graphChange(g, m => { const from = ownSteps(m, n.at); const step = from[id]; delete from[id]; const own = to.at.lane ? 'lane' : 'stage'; ownSteps(m, { ...to.at, own }, own)[id] = step; }, to.id + '/' + id);
          toast(id + T(' moved to ', ' déplacée vers ') + (g.groups.find(x => x.id === to.id)?.label || to.id), 'info');
          return;
        }
        if (flow) return render(); // dropped nowhere: back to its place
        clearTimeout(saveTimer); saveTimer = setTimeout(() => graphCall(g, 'layout', { pos: JSON.stringify(g.pos) }), 500);
        drawGroups(); light(target());
      }
    });
    svg.addEventListener('dblclick', () => { if (target()) focus(); });
    svg.addEventListener('wheel', e => { e.preventDefault(); const r = svg.getBoundingClientRect(); zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    if (map) { const go = e => { const r = map.getBoundingClientRect(), v = svg.getBoundingClientRect(); const x = all[0] - 30 + (e.clientX - r.left) / mapScale, y = all[1] - 30 + (e.clientY - r.top) / mapScale; g.pan = [v.width / 2 - x * g.zoom, v.height / 2 - y * g.zoom]; apply(); }; map.addEventListener('pointerdown', e => { map.setPointerCapture(e.pointerId); go(e); }); map.addEventListener('pointermove', e => { if (e.buttons) go(e); }); }
    /** The closest card in a direction, for the arrow keys. */
    const nearest = (id, dx, dy) => { const [x, y] = P[id] || P[cards[0].id]; return cards.filter(n => n.id !== id).map(n => { const [a, b] = [P[n.id][0] - x, P[n.id][1] - y]; const along = a * dx + b * dy, aside = Math.abs(a * dy) + Math.abs(b * dx); return { id: n.id, along, d: along + aside * 2.5 }; }).filter(n => n.along > 4).sort((a, b) => a.d - b.d)[0]?.id; };
    const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    svg.addEventListener('keydown', e => {
      if (e.altKey) return;
      if ((e.ctrlKey || e.metaKey)) { if (e.key === 'z' && g.undo?.length) { e.preventDefault(); undo(); } return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && editable) { const n = byId[g.pick]; if (n?.at && n.at.step !== 'deliver' && n.kind !== 'trigger') { e.preventDefault(); graphChange(g, m => { delete ownSteps(m, n.at)[n.at.step]; }, null); } return; }
      if (ARROWS[e.key] && cards.length) { e.preventDefault(); const from = g.pick && P[g.pick] ? g.pick : cards.find(n => n.group === g.pickGroup)?.id; const to = from ? nearest(from, ...ARROWS[e.key]) : cards[0].id; if (to) choose('node', to); return; }
      if (e.key === 'Enter' && cardOf[g.pick]?.fold) { e.preventDefault(); return setFold(cardOf[g.pick].fold, false); }
      const act = { f: focus, F: focus, Enter: focus, 0: fit, '+': () => zoomBy(1.2), '=': () => zoomBy(1.2), '-': () => zoomBy(1 / 1.2), '/': () => document.querySelector('.gv-search')?.focus() }[e.key];
      if (act) { e.preventDefault(); act(); }
    });
    const undo = () => { const prev = g.undo.pop(); g.model = prev; graphCall(g, 'preview', { model: JSON.stringify(prev) }); };
    // ---- the panel -----------------------------------------------------------------------------------------------------
    const picked = byId[g.pick];
    const pickedGroup = g.groups.find(x => x.id === g.pickGroup);
    const pickedWire = g.pickWire ? links.filter(w => g.pickWire.includes(w.id)) : [];
    const froms = [...new Set(pickedWire.map(w => w.from))], tos = [...new Set(pickedWire.map(w => w.to))];
    const names = l => (l.length < 2 ? l.map(nameOf).join('') : l.slice(0, -1).map(nameOf).join(', ') + T(' and ', ' et ') + nameOf(l[l.length - 1]));
    const d = picked?.detail || {};
    const closeSide = () => choose(null);
    const jump = id => h('button', { type: 'button', class: 'gv-jump', onclick: () => goTo(id) }, nameOf(id));
    /** What comes before and after, each one a way to go there. */
    const around = id => {
      const ends = endsOf(id), job = flow?.jobs.find(j => j.id === (flow && cardOf[id] ? jobOf(id) : null));
      const uses = (w, side) => (w[side] === id) || (job && w[side] === job.id && (side === 'to' ? job.steps[0] : job.steps[job.steps.length - 1]) === id) || (!job && ends.includes(w[side]));
      const line = (label, l) => (l.length ? h('div', { class: 'row wrap small' }, h('span', { class: 'faint' }, label), ...[...new Set(l)].map(jump)) : null);
      return h('div', { class: 'stack sm' }, line(T('Before', 'Avant'), links.filter(w => uses(w, 'to')).map(w => w.from)), line(T('After', 'Après'), links.filter(w => uses(w, 'from')).map(w => w.to)));
    };
    const sideHead = (title, sub) => h('div', { class: 'row' }, h('strong', { class: 'mono gv-side-title' }, title), sub ? h('span', { class: 'faint small' }, sub) : null, h('span', { class: 'grow' }), btn('', focus, { icon: 'compass', kind: 'quiet', small: true, title: T('Bring it close (F)', 'L’approcher (F)') }), btn('', closeSide, { icon: 'x', kind: 'quiet', small: true, title: t('close') }));
    const pickedJob = pickedGroup && flow?.jobs.find(j => j.id === pickedGroup.id);
    const side = picked ? h('aside', { class: 'gv-side' },
      sideHead(say(picked.label), (g.model?.stages?.[picked.at?.stage]?.name || '') + (picked.at?.lane ? ' · ' + picked.at.lane : '')),
      d.what && d.what !== picked.label ? h('p', { class: 'muted small', style: 'margin:0' }, d.what) : null,
      picked.at?.own === 'stage' && picked.at.lane ? h('p', { class: 'small faint', style: 'margin:0' }, T('Shared by every lane of the track.', 'Partagée par toutes les voies de la piste.')) : null,
      around(picked.id),
      editable && picked.at ? graphStepPanel(g, picked) : h('div', { class: 'stack sm' }, d.how ? h('pre', { class: 'gv-code' }, d.how) : null,
        d.url || (picked.actions || []).length ? h('div', { class: 'row wrap' },
          ...(picked.actions || []).map(a => btn(say(a.label), () => graphAction(g, a), { small: true, kind: a.kind || '', icon: a.icon || 'play', busy: calling(g, callKey(a)) })),
          d.url ? btn(T('Open on the forge', 'Ouvrir sur la forge'), () => post('open:url', { url: d.url }), { small: true, icon: 'external' }) : null) : null))
      : pickedGroup ? h('aside', { class: 'gv-side' }, sideHead(say(pickedGroup.label), pickedJob ? pickedJob.count + T(pickedJob.count === 1 ? ' step' : ' steps', pickedJob.count === 1 ? ' étape' : ' étapes') : ''), around(pickedGroup.id),
        h('div', { class: 'stack sm' }, ...g.nodes.filter(n => n.group === pickedGroup.id).map(n => h('button', { type: 'button', class: 'gv-item', onclick: () => goTo(n.id) }, h('i', { class: 'gv-key ' + (n.stage || 'verify') }), h('span', { class: 'mono' }, n.label), h('span', { class: 'faint small ellipsis' }, n.sub || '')))),
        pickedJob?.count > 1 ? h('div', null, btn(pickedJob.folded ? T('Unfold', 'Déplier') : T('Fold into one card', 'Replier en une carte'), () => setFold(pickedGroup.id, !pickedJob.folded), { small: true, icon: 'layers' })) : null,
        editable && pickedGroup.at ? graphGroupPanel(g, pickedGroup) : null)
        : pickedWire.length ? h('aside', { class: 'gv-side' }, sideHead(pickedWire.length > 1 ? pickedWire.length + T(' links', ' liens') : T('Link', 'Lien')),
          h('div', { class: 'row wrap small' }, h('span', { class: 'faint' }, T('From', 'De')), ...froms.map(jump)), h('div', { class: 'row wrap small' }, h('span', { class: 'faint' }, T('To', 'Vers')), ...tos.map(jump)),
          flow ? h('p', { class: 'muted small', style: 'margin:0' }, names(tos) + (tos.length > 1 ? T(' start when ', ' démarrent quand ') : T(' starts when ', ' démarre quand ')) + names(froms) + (froms.length > 1 ? T(' have passed.', ' ont réussi.') : T(' has passed.', ' a réussi.'))) : null) : null;
    const close = async () => { if (g.dirty && !await ask({ title: T('Close the graph?', 'Fermer le graphe ?'), text: T('The changes are not written into ci/ci.yml.', 'Les modifications ne sont pas écrites dans ci/ci.yml.'), confirm: T('Close', 'Fermer'), danger: true })) return; S.graph = null; render(); };
    const problems = g.problems?.length ? h('div', { class: 'gv-problems small' }, ic('warn'), h('span', null, g.problems.slice(0, 4).join(' · ') + (g.problems.length > 4 ? ' …' : ''))) : null;
    // ---- the bar: the zones, the search, what is shown -------------------------------------------------------------------
    const legend = Object.entries(g.legend || STAGE).map(([k, label]) => [k, label, g.nodes.filter(n => n.kind !== 'trigger' && n.kind !== 'end' && (n.stage || 'verify') === k).length]).filter(x => x[2]);
    const hits = cards.filter(found);
    const foldable = flow ? flow.jobs.filter(j => j.frame && j.count > 1) : [];
    const skipped = flow ? g.nodes.filter(n => n.kind === 'skip').length : 0;
    const nextHit = back => { if (!hits.length) return; const i = hits.findIndex(n => n.id === g.hit); const n = hits[(i + (back ? -1 : 1) + hits.length) % hits.length]; g.hit = n.id; reveal(boundsOf(new Set([n.id]), new Set())); for (const [id, e] of Object.entries(nodeEls)) e.classList.toggle('hit', id === n.id); };
    const tools = h('span', { class: 'gv-tools' }, btn('', () => zoomBy(1.2), { icon: 'plus', small: true, title: T('Zoom in (+)', 'Zoomer (+)') }), btn('−', () => zoomBy(1 / 1.2), { small: true, title: T('Zoom out (-)', 'Dézoomer (-)') }), btn('', fit, { icon: 'compass', small: true, title: T('See everything (0)', 'Tout voir (0)') }));
    const bar = g.nodes.length ? h('div', { class: 'gv-bar' },
      ...(legend.length > 1 ? legend : []).map(([k, label, n]) => h('button', { type: 'button', class: 'gv-zone' + (g.zone === k ? ' on' : ''), 'aria-pressed': g.zone === k ? 'true' : 'false', title: T('Show only this zone', 'Voir seulement cette zone'), onclick: () => zone(k) }, h('i', { class: 'gv-key ' + k }), label, h('span', { class: 'faint' }, String(n)))),
      h('input', { class: 'input gv-search', placeholder: T('Find a step ( / )', 'Trouver une étape ( / )'), value: g.q || '', 'aria-label': T('Find a step', 'Trouver une étape'),
        oninput: e => { g.q = e.target.value; g.pick = g.pickGroup = g.pickWire = g.zone = g.hit = null; g.searching = true; render(); },
        onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); nextHit(e.shiftKey); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); g.q = ''; g.keys = true; render(); } } }),
      (g.q || '').trim() ? h('span', { class: 'faint small', role: 'status' }, hits.length + T(hits.length === 1 ? ' found' : ' found', hits.length === 1 ? ' trouvée' : ' trouvées')) : null,
      h('span', { class: 'grow' }),
      skipped ? h('label', { class: 'row small gv-check' }, h('input', { type: 'checkbox', checked: !!g.hideSkipped, onchange: e => { g.hideSkipped = e.target.checked; if (byId[g.pick]?.kind === 'skip') g.pick = null; g.pickWire = null; g.fitted = false; render(); } }), T('Hide the skipped steps', 'Cacher les étapes ignorées') + ' (' + skipped + ')') : null,
      foldable.length > 1 ? btn(foldable.every(j => j.folded) ? T('Unfold all', 'Tout déplier') : T('Fold all', 'Tout replier'), () => { g.folded = foldable.every(j => j.folded) ? new Set() : new Set(foldable.map(j => j.id)); g.pick = g.pickWire = null; g.fitted = false; render(); }, { small: true, kind: 'quiet', icon: 'layers' }) : null, tools) : null;
    const onEscape = e => { if (e.key !== 'Escape' || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return; if (target()) { g.zone = null; g.q = ''; choose(null); } else close(); };
    const wrap = h('div', { class: 'gv', role: 'dialog', 'aria-label': g.title, onkeydown: onEscape },
      h('div', { class: 'gv-head' }, ic('flow'), h('strong', null, g.title), g.editor ? pluginBadge((S.plugins?.items || []).find(x => x.id === g.editor.plugin)?.name || g.editor.plugin) : null, g.version ? tag('v' + g.version) : null, g.dirty ? state(T('not written', 'non écrit'), 'warn') : g.saved ? state(T('written', 'écrit'), 'ok') : null, g.busy ? h('span', { class: 'gv-line faint small ellipsis' }, g.line || T('updating…', 'mise à jour…')) : null, ...(g.notes || []).slice(0, 2).map(x => h('span', { class: 'faint small ellipsis' }, x)), h('span', { class: 'grow' }),
        editable ? btn(T('Add a track', 'Ajouter une piste'), async () => {
          const r = await ask({ title: T('New track', 'Nouvelle piste'), text: T('Tracks run one after the other; the new one runs last.', 'Les pistes s’exécutent l’une après l’autre ; la nouvelle passe en dernier.'), fields: [{ id: 'a', label: T('Name', 'Nom'), required: true, pattern: /^[a-z][a-z0-9-]{0,20}$/, patternHint: T('lowercase letters, digits, -', 'minuscules, chiffres, -') }], confirm: T('Add', 'Ajouter') });
          if (r && !g.model.stages.some(s => s.name === r.a)) graphChange(g, m => { m.stages.push({ name: r.a, steps: { deliver: { skip: T('nothing to deliver yet', 'rien à livrer pour l’instant') } } }); });
        }, { icon: 'plus', small: true }) : null,
        editable && g.undo?.length ? btn('', undo, { icon: 'refresh', small: true, kind: 'quiet', title: T('Undo (Ctrl+Z)', 'Annuler (Ctrl+Z)') }) : null,
        ...(g.actions || []).map(a => btn(say(a.label), () => graphAction(g, a), { small: true, kind: a.kind || '', icon: a.icon || 'play', busy: calling(g, callKey(a)), title: a.title ? say(a.title) : undefined })),
        flow || !Object.keys(g.pos).some(id => g.base?.[id] !== g.pos[id]) ? null : btn(T('Reset the layout', 'Réinitialiser la disposition'), () => { g.pos = { ...(g.base || {}) }; g.fitted = false; graphCall(g, 'layout', { pos: '{}' }); render(); }, { icon: 'layers', small: true }),
        g.file ? btn(T('Open ci/ci.yml', 'Ouvrir ci/ci.yml'), () => post('open:workspaceFile', { file: g.file }), { icon: 'edit', small: true }) : null,
        editable && g.dirty ? btn(T('Discard', 'Abandonner'), () => { g.undo = []; graphCall(g, 'graph'); }, { small: true }) : null,
        editable ? btn(T('Write ci/ci.yml', 'Écrire ci/ci.yml'), () => graphCall(g, 'apply', { model: JSON.stringify(g.model) }), { icon: 'check', small: true, kind: 'primary', disabled: !g.dirty || !!g.problems?.length || calling(g, 'apply editor') }) : null,
        btn('', close, { icon: 'x', kind: 'quiet', small: true, title: t('close') })),
      problems,
      g.legacy && g.dirty ? h('div', { class: 'gv-problems small faint' }, ic('info'), h('span', null, T('Writing moves ci/ci.yml to version 3 (tracks); its comments are replaced by the standard header.', 'L’écriture passe ci/ci.yml en version 3 (pistes) ; ses commentaires sont remplacés par l’en-tête standard.'))) : null,
      bar,
      h('div', { class: 'gv-body' }, g.nodes.length ? h('div', { class: 'gv-stage-area' }, svg, map) : h('div', { class: 'empty' }, ic('flow'), h('h3', null, g.legacyVersion ? T('Version ', 'Version ') + g.legacyVersion + T(' is no longer read', ' n’est plus lue') : T('Nothing to draw', 'Rien à dessiner')), ...(g.notes || []).map(x => h('p', null, x)), g.legacyVersion && g.editor ? btn(T('Upgrade to version 3', 'Passer en version 3'), () => graphCall(g, 'upgrade'), { kind: 'primary', icon: 'wand' }) : null), side),
      editable ? h('div', { class: 'gv-foot small faint' }, T('Click a step to edit it, a frame to add a step or lanes; drag a check into another frame to move it; Delete removes the selected step. Click a link to follow it; arrows move, F brings close, 0 shows everything, Esc lets go.', 'Cliquez une étape pour la modifier, un cadre pour ajouter une étape ou des voies ; glissez un contrôle dans un autre cadre pour le déplacer ; Suppr retire l’étape choisie. Cliquez un lien pour le suivre ; les flèches déplacent, F approche, 0 montre tout, Échap relâche.')) : null);
    light(target());
    queueMicrotask(() => {
      if (!g.nodes.length) return;
      if (!g.fitted) { g.fitted = true; fit(); } else if (g.focusNext) focus(); else if (g.keys) reveal(boundsOfTarget()); else apply();
      if (g.keys) svg.focus({ preventScroll: true });
      if (g.searching) { const q = document.querySelector('.gv-search'); if (q && document.activeElement !== q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }
      g.keys = g.focusNext = g.searching = false;
    });
    return wrap;
  }

  /**
   * The table view of a plugin ({ view: { kind: 'table', ... } }): rows with columns, a state per row, a search, a
   * selection, and actions. An action of the header with `selection: true` gets the ids of the selected rows (ids,
   * comma-separated); an action of a row gets its id. Like the graph, its answer replaces the view in place.
   * A table never scrolls sideways: texts wrap, and in a narrow window each row becomes a card. Columns with a `width`
   * (their share of the row) keep it whatever they hold. A cell { text, sub, tone, mono } has a second, quieter line;
   * `group` (a facet) puts the rows under a heading per value, when there is more than one.
   */
  /** A pattern sent by a plugin (a string): a RegExp, or nothing when it does not compile. */
  const safeRegex = p => { try { return new RegExp(p); } catch { return undefined; } };
  async function tableAction(tv, a, ids, given) {
    const key = callKey(a, ids);
    // back: the graph the table came from is still there, shown at once as it was left
    if (a.back && S.graph?.source === tv.source) { S.table = null; render(); return; }
    if (calling(tv, key) || (tv.selectionScope === 'visible' && tv.busy)) return;
    let more = given || {};
    if (!given && a.fields?.length) {
      const r = await ask({ title: a.label, text: a.confirm || '', confirm: a.label, danger: !!a.danger, fields: a.fields.map(f => ({ ...f, pattern: typeof f.pattern === 'string' ? safeRegex(f.pattern) : undefined, options: f.options?.map(o => (typeof o === 'object' ? o : { value: o, label: o })) })) });
      if (!r) return;
      more = r;
    } else if (!given && a.confirm && !await ask({ title: a.label, text: typeof a.confirm === 'string' ? a.confirm.replace('{n}', String(ids?.length || 0)) : '', confirm: a.label, danger: !!a.danger })) return;
    if (tv.selectionScope === 'visible' && (S.table !== tv || tv.busy || (a.selection && ids?.some(id => !tv.sel.has(id))))) return;
    const callId = begin(tv, key); render();
    post('plugin:call', { id: tv.source, command: a.command, callId, args: { repo: tv.repo, ...(a.args || {}), ...(ids ? { ids: ids.join(',') } : {}), ...more } });
  }
  const newGraph = (v, source) => ({ ...v, source, base: v.pos || {}, pos: { ...(v.pos || {}) }, zoom: 1, pan: [24, 24], pick: null, undo: [] });
  // A table can ask to be read again: `every` seconds (30 at least), with the command of `again`, while its tab is in
  // view and nobody is choosing or typing in it. Hidden, it stops; shown again, it reads at once when it is late.
  const again = () => {
    const tv = S.table;
    if (!tv?.every || !tv.again?.command || document.visibilityState !== 'visible') return;
    tv.readAt ||= Date.now();
    if (Date.now() - tv.readAt < Math.max(30, Number(tv.every) || 0) * 1000 || tv.busy || tv.order || S.dragging || tv.sel?.size || document.querySelector('.overlay') || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || '')) return;
    tv.readAt = Date.now();
    tableAction(tv, { label: tv.title, command: tv.again.command, args: tv.again.args });
  };
  setInterval(again, 5000);
  document.addEventListener('visibilitychange', again);
  // A filtered-selection view only keeps rows that the user can currently see.
  // Existing table plugins keep their cross-filter selection behaviour.
  function tableSelection(tv, shown) {
    const allowed = new Set((tv.selectionScope === 'visible' ? shown : tv.rows || []).map(r => r.id));
    if (tv.selectionScope === 'visible') for (const id of tv.sel) if (!allowed.has(id)) tv.sel.delete(id);
    return [...tv.sel].filter(id => allowed.has(id));
  }
  function tableKeepsState(old, next) {
    return (old.viewKey == null && next.viewKey == null) || (old.viewKey === next.viewKey && old.repo === next.repo);
  }
  function nextTable(old, next, source) {
    const keep = tableKeepsState(old, next);
    const selection = new Set((next.rows || []).map(r => r.id));
    return { ...next, source, q: keep ? old.q : '', filter: keep ? old.filter : next.filter, tab: keep ? old.tab : next.tab,
      calls: old.calls, busy: old.busy, sel: new Set(keep ? [...(old.sel || [])].filter(id => selection.has(id)) : []) };
  }
  /**
   * Rows put in another order by hand: `reorder: { command, place }` in the view, `move: '<key>'` on the rows (those of
   * one key go together), `held: '<why>'` on those that keep their place: what came after them cannot pass before.
   * The order goes to the command (args.order, keys comma-separated) once it is applied, not at each move.
   */
  const moves = {
    items(tv) { const m = new Map(); for (const r of tv.rows || []) if (r.move) { const x = m.get(r.move) || { key: r.move, held: '' }; x.held ||= r.held || ''; m.set(r.move, x); } return m; },
    order(tv) { return tv.order || [...this.items(tv).keys()]; },
    first(tv, key) { const items = [...this.items(tv).values()], own = items.findIndex(x => x.key === key), now = this.order(tv); return Math.max(0, ...items.slice(0, own).filter(x => x.held).map(x => now.indexOf(x.key) + 1)); },
    to(tv, key, at) {
      if (this.items(tv).get(key)?.held) return;
      const now = this.order(tv), i = Math.max(this.first(tv, key), Math.min(now.length - 1, at)), rest = now.filter(k => k !== key); rest.splice(i, 0, key);
      tv.order = rest.join() === [...this.items(tv).keys()].join() ? null : rest;
    },
    sort(tv, list, keyOf = r => r.move) { const now = this.order(tv), all = list.filter(keyOf).map((r, i) => ({ r, i })).sort((a, b) => now.indexOf(keyOf(a.r)) - now.indexOf(keyOf(b.r)) || a.i - b.i); let n = 0; return list.map(r => (keyOf(r) ? all[n++].r : r)); },
    grab(tv, key, e) {
      if (e.button) return;
      e.preventDefault(); const grip = e.currentTarget, body = grip.closest('.tv-body'), before = tv.order, keyOf = x => x.dataset.move; let y = e.clientY, timer;
      const rows = () => [...body.querySelectorAll('tr[data-move]')], mark = on => { for (const r of rows()) r.classList.toggle('tv-drag', on && keyOf(r) === key); };
      const place = () => {
        // the block whose middle the finger has passed
        const now = this.order(tv), from = now.indexOf(key), mid = k => { const l = rows().filter(r => keyOf(r) === k).map(r => r.getBoundingClientRect()); return (l[0].top + l.at(-1).bottom) / 2; };
        let to = from; while (to > 0 && y < mid(now[to - 1])) to--; if (to === from) while (to < now.length - 1 && y > mid(now[to + 1])) to++;
        if (to === from) return;
        this.to(tv, key, to); const list = rows(), slots = list.map(r => { const s = document.createComment(''); r.replaceWith(s); return s; }); this.sort(tv, list, keyOf).forEach((r, i) => { slots[i].replaceWith(r); const p = r.querySelector('.tv-place'); if (p) p.textContent = 'n° ' + (i + 1); });
      };
      const near = () => { const b = body.getBoundingClientRect(), d = y < b.top + 48 ? -10 : y > b.bottom - 48 ? 10 : 0; if (d) { body.scrollTop += d; place(); } };
      const move = ev => { y = ev.clientY; place(); };
      const end = keep => { clearInterval(timer); removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); removeEventListener('keydown', esc, true); S.dragging = false; if (!keep) tv.order = before; render(); };
      const up = () => end(true), cancel = () => end(false), esc = ev => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); end(false); } };
      // the page listens, not the row: a row put elsewhere in the page loses the pointer it had captured
      S.dragging = true; mark(true); timer = setInterval(near, 30); addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', cancel); addEventListener('keydown', esc, true);
    },
  };
  function tableView(tv) {
    tv.sel ||= new Set();
    const cols = tv.columns || [];
    const q = (tv.q || '').toLowerCase();
    // filters of the view: { id, label, options: [{ value, label }] }, matched against row.facets[id] (a value or a list)
    tv.filter ||= {};
    const facet = (r, f) => { const v = r.facets?.[f.id]; return Array.isArray(v) ? v.map(String) : v == null ? [] : [String(v)]; };
    // a cell is a text, or { text, tone } shown as a coloured state (a matrix of states)
    const cellText = (r, c) => { const v = r.cells?.[c.id]; return v && typeof v === 'object' ? String(v.text ?? '') : String(v ?? ''); };
    const found = (r, c) => (cellText(r, c) + ' ' + (r.cells?.[c.id]?.sub ?? '')).toLowerCase().includes(q);
    const shown = (tv.rows || []).filter(r => (!q || (tv.group && String(r.facets?.[tv.group] ?? '').toLowerCase().includes(q)) || cols.some(c => found(r, c))) && (tv.filters || []).every(f => !tv.filter[f.id] || facet(r, f).includes(tv.filter[f.id])));
    const ids = tableSelection(tv, shown);
    const all = shown.length && shown.every(r => tv.sel.has(r.id));
    const close = () => { S.table = null; render(); };
    // a long explanation is folded: the rows keep the height of the window
    const foot = v => (!v.foot ? null : v.foot.length <= 160 ? h('div', { class: 'gv-foot small faint' }, v.foot) : h('details', { class: 'gv-foot small faint', open: !!v.footOpen, ontoggle: e => { v.footOpen = e.target.open; } }, h('summary', null, T('How to read this table', 'Lire ce tableau')), v.foot));
    const navigation = (tv.actions || []).filter(a => a.navigation === true);
    // what the view is about, in a list of the bar: `inline` on an action whose only field is a list
    const choice = a => a.inline === true && !a.selection && a.fields?.length === 1 && a.fields[0].type === 'select';
    const choices = (tv.actions || []).filter(choice), commands = (tv.actions || []).filter(a => a.navigation !== true && !choice(a));
    const nav = navigation.length ? h('nav', { class: 'tv-navigation', 'aria-label': T('Sections', 'Sections') },
      ...navigation.map(a => h('button', { type: 'button', class: a.active ? 'on' : '', 'aria-current': a.active ? 'page' : undefined,
        disabled: !!tv.busy, onclick: () => tableAction(tv, a) }, a.icon ? ic(a.icon) : null, a.label))) : null;
    const controls = [
      ...choices.map(a => { const f = a.fields[0]; return h('select', { class: 'input tv-filter tv-choice', 'aria-label': f.label, title: a.title || f.label, disabled: !!tv.busy, onchange: e => tableAction(tv, a, null, { [f.id]: e.target.value }) },
        ...(f.options || []).map(o => { const v = typeof o === 'object' ? o : { value: o, label: o }; return h('option', { value: String(v.value), selected: String(v.value) === String(f.value ?? '') }, v.label || v.value); })); }),
      // a filter with a single value says nothing
      ...(tv.filters || []).filter(f => tv.filter[f.id] || new Set((tv.rows || []).flatMap(r => facet(r, f))).size > 1).map(f => h('select', { class: 'input tv-filter', 'aria-label': f.label, title: f.label, onchange: e => { tv.filter[f.id] = e.target.value; render(); } },
        h('option', { value: '', selected: !tv.filter[f.id] }, f.label + T(': all', ' : tous')),
        ...(f.options || []).map(o => { const n = (tv.rows || []).filter(r => facet(r, f).includes(String(o.value))).length; return h('option', { value: String(o.value), selected: tv.filter[f.id] === String(o.value) }, (o.label || o.value) + ' (' + n + ')'); }))),
      h('input', { class: 'input tv-search', placeholder: T('Search', 'Rechercher'), value: tv.q || '', oninput: e => { tv.q = e.target.value; render(); const el = document.querySelector('.tv-search'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } } }),
      ...(tv.select && tv.selectionScope === 'visible' ? [
        h('span', { class: 'faint small', role: 'status' }, ids.length + '/' + shown.length + T(' selected', ' sélectionné(s)')),
        btn(all ? T('Deselect filtered', 'Désélectionner les résultats') : T('Select filtered', 'Sélectionner les résultats'), () => { for (const r of shown) all ? tv.sel.delete(r.id) : tv.sel.add(r.id); render(); }, { icon: 'check', small: true, disabled: !shown.length || tv.busy }),
        btn(T('Clear', 'Effacer'), () => { tv.sel.clear(); render(); }, { icon: 'x', small: true, kind: 'quiet', disabled: !ids.length || tv.busy }),
      ] : []),
      ...commands.map(a => btn(a.selection ? a.label + (ids.length ? ' (' + ids.length + ')' : '') : a.label, () => tableAction(tv, a, a.selection ? ids : null), { small: true, kind: a.kind || '', icon: a.icon || 'play', busy: calling(tv, callKey(a, a.selection ? ids : null)), disabled: (a.selection && !ids.length) || (tv.selectionScope === 'visible' && !!tv.busy), title: a.title })),
    ];
    const head = h('div', { class: 'gv-head' }, ic(tv.icon || 'list'), h('strong', null, tv.title), pluginBadge((S.plugins?.items || []).find(x => x.id === tv.source)?.name || tv.source), tv.busy || tv.loading ? h('span', { class: 'faint small row', role: 'status' }, h('span', { class: 'spin' }), h('span', { class: 'tv-line ellipsis' }, tv.line || (tv.loading ? T('reading…', 'lecture…') : T('working…', 'en cours…')))) : null,
      ...(tv.notes || []).slice(0, 3).map(x => h('span', { class: 'faint small ellipsis' }, x)), h('span', { class: 'grow' }),
      ...(nav ? [] : controls), btn('', close, { icon: 'x', kind: 'quiet', small: true, title: t('close') }));
    const toolbar = nav ? h('div', { class: 'tv-workspace-tools' }, ...controls) : null;
    const check = (on, fn, label) => h('input', { type: 'checkbox', checked: on, 'aria-label': label, onclick: e => { e.stopPropagation(); fn(e.target.checked); } });
    const patch = tv.layout === 'diff';
    const patchTone = r => ['ok','bad','info'].includes(r.tone) ? ' tv-diff-' + r.tone : '';
    // the shares of the columns, whatever they add up to; the boxes and the actions have a size of their own
    const share = cols.reduce((n, c) => n + (Number(c.width) || 0), 0);
    const fit = !patch && share > 0;
    const most = Math.max(0, ...shown.map(r => (r.actions || []).reduce((n, a) => n + (a.icon && !a.text ? 30 : 42 + 7 * String(a.label || '').length), (r.url ? 30 : 0) + (r.move ? 30 : 0))));
    const span = cols.length + (tv.select ? 1 : 0) + (patch ? 0 : 1);
    const colgroup = fit ? h('colgroup', null, tv.select ? h('col', { style: 'width:34px' }) : null, ...cols.map(c => h('col', { style: 'width:' + Math.round((Number(c.width) || 1) / share * 1000) / 10 + '%' })), h('col', { style: 'width:' + Math.max(44, most + 16) + 'px' })) : null;
    // a long name breaks after _ / or -, not in the middle of a word
    const soft = text => String(text).split(/(?<=[_/\-])(?=.)/).flatMap((x, n) => (n ? [h('wbr'), x] : [x]));
    const cell = (r, c, i) => {
      const v = r.cells?.[c.id];
      if (patch) return cellText(r, c);
      if (v && typeof v === 'object') {
        if (!v.text) return h('span', { class: 'faint' }, '·');
        const main = r.move && c.id === tv.reorder?.place ? h('span', { class: 'tv-place' }, 'n° ' + (places.get(r.id) || '')) : v.tone === undefined ? h('span', { class: v.mono ? 'mono' : '' }, ...soft(v.text)) : fit ? h('span', { class: 'state ' + (v.tone || '') }, h('span', null, ...soft(v.text))) : state(String(v.text), v.tone || '');
        return v.sub ? h('div', { class: 'tv-two' }, main, h('div', { class: 'tv-sub' + (v.tone === undefined ? '' : ' in') }, String(v.sub))) : main;
      }
      if (i === 0 && r.tone !== undefined && !cols.some(x => x.state)) return h('span', { class: 'row' }, h('i', { class: 'tv-dot ' + (r.tone || '') }), cellText(r, c));
      return c.state ? state(cellText(r, c), r.tone || '') : cellText(r, c);
    };
    // a heading per value of the group, when there is something to tell apart
    const groupOf = r => String(r.facets?.[tv.group] ?? '');
    const grouped = !!tv.group && !patch && new Set((tv.rows || []).map(groupOf)).size > 1;
    const listed = grouped ? [...new Set(shown.map(groupOf))].flatMap(g => { const of = shown.filter(r => groupOf(r) === g); return [{ heading: g, count: of.length }, ...of]; }) : shown;
    // rows to put in order by hand: all of them in sight, or none
    const sorting = !!tv.reorder?.command && !patch && shown.length === (tv.rows || []).length && moves.items(tv).size > 1;
    const lines = sorting ? moves.sort(tv, listed, r => (r.heading === undefined ? r.move : '')) : listed; let n = 0;
    const places = new Map(lines.filter(r => r.move).map(r => [r.id, ++n]));
    const grip = r => { const at = moves.order(tv).indexOf(r.move), go = to => { moves.to(tv, r.move, to); render(); [...document.querySelectorAll('.tv-grip')].find(x => x.dataset.row === String(r.id))?.focus(); }, held = moves.items(tv).get(r.move)?.held;
      return h('button', { class: 'tv-grip', type: 'button', 'data-row': String(r.id), disabled: !!held || tv.busy, title: held || T('Drag to change the order (or arrow keys)', 'Glissez pour changer l’ordre (ou les flèches)'), 'aria-label': T('Move', 'Déplacer') + ' ' + (places.get(r.id) || ''),
        onpointerdown: e => moves.grab(tv, r.move, e), onkeydown: e => { const to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: Infinity }[e.key]; if (to !== undefined) { e.preventDefault(); go(to); } } }, ic(held ? 'lock' : 'grip')); };
    const table = h('table', { class: 'v-table tv-table' + (patch ? ' tv-diff' : '') + (fit ? ' tv-fit' : '') + (tv.labels === false ? ' tv-plain' : '') }, colgroup,
      h('thead', null, h('tr', null, tv.select ? h('th', { class: 'tv-check' }, check(all, on => { for (const r of shown) on ? tv.sel.add(r.id) : tv.sel.delete(r.id); render(); }, T('Select all', 'Tout sélectionner'))) : null, ...cols.map(c => h('th', null, c.label)), patch ? null : h('th', null, ''))),
      h('tbody', null, ...lines.map(r => (r.heading !== undefined ? h('tr', { class: 'tv-group' }, h('th', { colspan: span, scope: 'colgroup' }, r.heading, h('span', { class: 'faint' }, ' ' + r.count))) : h('tr', { 'data-move': sorting && r.move ? r.move : undefined, class: (tv.sel.has(r.id) ? 'on' : '') + (patch ? patchTone(r) : ''), onclick: tv.select ? e => { if (e.target.closest('button, a, input, select')) return; tv.sel.has(r.id) ? tv.sel.delete(r.id) : tv.sel.add(r.id); render(); } : null },
        tv.select ? h('td', { class: 'tv-check' }, check(tv.sel.has(r.id), on => { on ? tv.sel.add(r.id) : tv.sel.delete(r.id); render(); }, String(r.id))) : null,
        ...cols.map((c, i) => h('td', { 'data-label': c.label, class: (c.mono ? 'mono small' : '') + (c.preserve ? ' tv-code' : '') + ([undefined, null, ''].includes(r.cells?.[c.id]?.text ?? r.cells?.[c.id]) ? ' tv-none' : '') }, ...(i === 0 && sorting && r.move ? [h('div', { class: 'tv-moves' }, grip(r), cell(r, c, i))] : [cell(r, c, i)]))),
        patch ? null : h('td', { class: 'tv-actions' }, h('span', { class: 'row' }, sorting && r.move && !moves.items(tv).get(r.move).held && moves.order(tv).indexOf(r.move) > moves.first(tv, r.move) ? btn('', () => { moves.to(tv, r.move, 0); render(); }, { small: true, kind: 'quiet', icon: 'up', title: T('First', 'En premier'), disabled: tv.busy }) : null, ...(r.actions || []).map(a => btn(a.icon && !a.text ? '' : a.label, e => { tableAction(tv, a, [r.id]); }, { small: true, kind: 'quiet', icon: a.icon || 'play', title: a.label, busy: calling(tv, callKey(a, [r.id])) })), r.url ? btn('', () => post('open:url', { url: r.url }), { small: true, kind: 'quiet', icon: 'external', title: r.urlTitle || T('Open on the forge', 'Ouvrir sur la forge') }) : null)))))));
    if (tv.layout === 'vault') return h('div', { class: 'gv', role: 'dialog', 'aria-label': tv.title, onkeydown: e => { if (e.key === 'Escape' && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) close(); } },
      head, nav, toolbar, tv.problems?.length ? h('div', { class: 'gv-problems small' }, ic('warn'), h('span', null, tv.problems.slice(0, 4).join(' · '))) : null,
      h('div', { class: 'tv-body' }, vaultLayout(tv, shown, cols, check, all)), foot(tv));
    return h('div', { class: 'gv', role: 'dialog', 'aria-label': tv.title, onkeydown: e => { if (e.key === 'Escape' && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) close(); } },
      head, nav, toolbar,
      tv.problems?.length ? h('div', { class: 'gv-problems small' }, ic('warn'), h('span', null, tv.problems.slice(0, 4).join(' · '))) : null,
      h('div', { class: 'tv-body' }, shown.length ? h('div', { class: 'v-wrap' }, table) : h('div', { class: 'empty' }, ic(tv.icon || 'list'), h('h3', null, tv.loading ? T('Reading…', 'Lecture…') : tv.empty || T('Nothing to show', 'Rien à afficher')))),
      tv.order ? h('div', { class: 'tv-order', role: 'status' }, h('span', { class: 'grow' }, T('New order, not applied yet.', 'Nouvel ordre, pas encore appliqué.')), btn(t('cancel'), () => { tv.order = null; render(); }, { small: true, disabled: tv.busy }),
        btn(T('Apply', 'Appliquer'), () => tableAction(tv, { label: T('Apply', 'Appliquer'), command: tv.reorder.command, args: { ...(tv.reorder.args || {}), order: tv.order.join(',') } }), { small: true, kind: 'primary', icon: 'check', busy: !!tv.busy })) : null,
      foot(tv));
  }

  /**
   * A table laid out as the Vault screen: tabs per value of `tv.tabs` (a facet, with All and the counts), then one panel
   * with the keys. A cell may be { text, kind: code | tag | dots | state, tone, sub, action }: an action opens the form of
   * that cell (one environment) through the plugin.
   */
  function vaultLayout(tv, shown, cols, check, all) {
    const facetOf = r => String(r.facets?.[tv.tabs] ?? '');
    const tabs = [...new Set((tv.rows || []).map(facetOf))].sort((a, b) => (a === 'shared' ? -1 : b === 'shared' ? 1 : a.localeCompare(b)));
    tv.tab ||= '*';
    if (tv.tab !== '*' && !tabs.includes(tv.tab)) tv.tab = '*';
    const rows = shown.filter(r => tv.tab === '*' || facetOf(r) === tv.tab);
    const visible = cols.filter(c => !(tv.tab !== '*' && c.id === tv.tabs));
    const cellOf = (r, c) => {
      const v = r.cells?.[c.id];
      if (v == null || typeof v !== 'object') return h('td', { 'data-label': c.label }, String(v ?? ''));
      const act = v.action ? () => tableAction(tv, v.action, [r.id]) : null;
      let inner;
      if (v.kind === 'code') inner = [h('code', null, v.text), v.sub ? h('div', { class: 'faint small' }, v.sub) : null];
      else if (v.kind === 'tag') inner = [h('span', { class: 'tag' }, v.text)];
      else if (!v.text) return h('td', { class: 'v-env none', 'data-label': c.label }, h('span', { class: 'faint' }, '·'));
      else if (v.kind === 'dots') inner = [h('div', { class: 'v-val' }, h('span', { class: 'mono v-text' }, v.text), act ? h('span', { class: 'v-tools' }, btn('', act, { icon: 'edit', kind: 'quiet', small: true, title: v.action.label, busy: calling(tv, callKey(v.action, [r.id])) })) : null)];
      else inner = [h('div', { class: 'v-val' }, act ? h('button', { class: 'tag action ' + (v.tone || ''), onclick: act, title: v.title || v.action.label }, v.text) : state(v.text, v.tone || ''))];
      return h('td', { class: c.id === 'key' ? 'v-key' : /^(dev|staging|prod)$/.test(c.id) || c.env ? 'v-env' + (v.tone === 'warn' || v.tone === 'bad' ? ' todo' : '') : '', 'data-label': c.label }, ...inner);
    };
    const count = x => (tv.rows || []).filter(r => x === '*' || facetOf(r) === x).length;
    const table = rows.length ? h('div', { class: 'v-wrap' }, h('table', { class: 'v-table tv-table' },
      h('thead', null, h('tr', null, tv.select ? h('th', { class: 'tv-check' }, check(rows.length && rows.every(r => tv.sel.has(r.id)), on => { for (const r of rows) on ? tv.sel.add(r.id) : tv.sel.delete(r.id); render(); }, T('Select all', 'Tout sélectionner'))) : null, ...visible.map(c => h('th', null, c.label)), h('th', { class: 'v-act' }, ''))),
      h('tbody', null, ...rows.map(r => h('tr', { class: tv.sel.has(r.id) ? 'on' : '' },
        tv.select ? h('td', { class: 'tv-check' }, check(tv.sel.has(r.id), on => { on ? tv.sel.add(r.id) : tv.sel.delete(r.id); render(); }, String(r.id))) : null,
        ...visible.map(c => cellOf(r, c)),
        h('td', { class: 'v-act' }, h('div', { class: 'r-act' }, ...(r.actions || []).map(a => btn(a.text ? a.label : '', () => tableAction(tv, a, [r.id]), { small: true, kind: 'quiet', icon: a.icon || 'play', title: a.label, busy: calling(tv, callKey(a, [r.id])) })), r.url ? btn('', () => post('open:url', { url: r.url }), { small: true, kind: 'quiet', icon: 'external', title: r.urlTitle || T('Open', 'Ouvrir') }) : null)))))))
      : h('div', { class: 'empty' }, ic(tv.icon || 'list'), h('h3', null, tv.loading ? T('Reading…', 'Lecture…') : tv.empty || T('Nothing to show', 'Rien à afficher')));
    return h('div', { class: 'stack', style: 'padding:12px 16px' },
      tv.tabs ? h('div', { class: 'v-scopes', role: 'tablist' }, ...['*', ...tabs].map(x => h('button', { class: 'v-scope' + (tv.tab === x ? ' active' : ''), role: 'tab', 'aria-selected': tv.tab === x ? 'true' : 'false', onclick: () => { tv.tab = x; render(); } }, ic(x === '*' ? 'table' : x === 'shared' ? 'layers' : 'source'), h('span', null, x === '*' ? T('All', 'Tout') : x), h('span', { class: 'count' }, String(count(x)))))) : null,
      panel({ title: tv.tab === '*' ? (tv.allTitle || T('Every key', 'Toutes les clés')) : tv.tab, sub: rows.length + ' ' + T(rows.length === 1 ? 'key' : 'keys', rows.length === 1 ? 'clé' : 'clés') }, table));
  }

  /** The public repository of the plugins: where it stands and the button that creates, clones and writes it. */
  // ---- tour of a plugin just enabled ------------------------------------------------------------------------------------
  const SLOT_PLACE = {
    'vault.publish': ['vault', T('next to Publish', 'à côté de Publier')], fleet: ['fleet', T('in the menu ⋯ of the toolbar, and on the selected repositories', 'dans le menu ⋯ de la barre, et sur les dépôts sélectionnés')],
    'repo.tools': ['projects', T('at the top of the screen', 'en haut de l’écran')], docs: ['docs', T('in the toolbar', 'dans la barre')], releases: ['releases', T('in the header', 'dans l’en-tête')],
    home: ['home', T('in the quick actions', 'dans les actions rapides')], 'repo.ci': ['ci', T('tab Contract and pipeline', 'onglet Contrat et pipeline')], 'repo.runners': ['ci', T('tab Runners', 'onglet Runners')],
    'branches.commit': ['branches', T('tab Graph: right click or ⋯ on a commit', 'onglet Graphe : clic droit ou ⋯ sur un commit')], 'branches.ref': ['branches', T('tab Graph: click on a branch', 'onglet Graphe : clic sur une branche')], 'branches.drop': ['branches', T('tab Graph: drag a branch onto another one', 'onglet Graphe : glisser une branche sur une autre')],
  };
  function startTour(p) {
    const seen = new Set();
    const steps = p.actions.map(a => ({ slot: a.slot, label: a.title, place: a.slot === 'repo.ci' && a.placement === 'runs' ? ['ci', T('tab Runs', 'onglet Exécutions')] : SLOT_PLACE[a.slot] })).filter(x => x.place && !seen.has(x.slot.split('.')[0] + x.place[0] + x.place[1]) && seen.add(x.slot.split('.')[0] + x.place[0] + x.place[1]));
    // a plugin with commands only: its card in the Plugins screen, unfolded, is where it lives
    if (!steps.length) steps.push({ slot: 'plugins', label: T('Its commands', 'Ses commandes'), place: ['plugins', T('its card, Run next to each command', 'sa carte, Lancer à côté de chaque commande')] });
    S.pluginOpen.add(p.id);
    S.tour = { plugin: p, steps, i: 0 };
    tourStep();
  }
  function tourStep() {
    const tr = S.tour; if (!tr) return;
    const st = tr.steps[tr.i];
    if (S.screen !== st.place[0]) go(st.place[0]); else render();
    // the element added by the plugin, when the screen shows it: highlighted
    setTimeout(() => {
      document.querySelectorAll('.tour-glow').forEach(e => e.classList.remove('tour-glow'));
      const el = document.querySelector('[data-plugin="' + tr.plugin.id + '"]');
      if (el) { el.classList.add('tour-glow'); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    }, 120);
  }
  /** What the plugins are doing, in a corner, one line each (several run side by side); the screen stays usable. */
  function pendingCards() {
    return h('div', { class: 'pending-stack', role: 'status', 'aria-live': 'polite' }, ...[...S.pending.entries()].map(([key, p]) => h('div', { class: 'pending-card', 'data-key': key },
      h('span', { class: 'spin' }), h('div', { class: 'grow' }, h('strong', { class: 'small' }, p.title), h('div', { class: 'small faint ellipsis pending-line' }, p.line || T('working…', 'en cours…'))),
      h('span', { class: 'small faint num pending-time' }, ''),
      btn('', () => { S.pending.delete(key); render(); }, { icon: 'x', kind: 'quiet', small: true, title: T('Hide (it goes on)', 'Masquer (ça continue)') }))));
  }
  function updatePending() {
    for (const [key, p] of S.pending || []) {
      const card = document.querySelector('.pending-card[data-key="' + CSS.escape(key) + '"]'); if (!card) continue;
      card.querySelector('.pending-line').textContent = p.line || T('working…', 'en cours…');
      const s = Math.round((Date.now() - p.started) / 1000); card.querySelector('.pending-time').textContent = s >= 3 ? s + ' s' : '';
    }
  }
  setInterval(() => { if (S.pending?.size) updatePending(); }, 1000);
  function tourCard() {
    const tr = S.tour; if (!tr) return null;
    const st = tr.steps[tr.i];
    // the tour ends where it started: the Plugins screen
    const end = () => { S.tour = null; document.querySelectorAll('.tour-glow').forEach(e => e.classList.remove('tour-glow')); if (S.screen !== 'plugins') go('plugins'); else render(); };
    return h('div', { class: 'tour-card', role: 'dialog', 'aria-label': T('New with the plugin', 'Nouveau avec le plugin') },
      h('div', { class: 'row' }, pluginBadge(tr.plugin.name), h('span', { class: 'grow' }), h('span', { class: 'small faint' }, (tr.i + 1) + ' / ' + tr.steps.length)),
      h('strong', null, st.label),
      h('p', { class: 'small muted', style: 'margin:0' }, t('nav.' + st.place[0]) + ' · ' + st.place[1] + (document.querySelector('[data-plugin="' + tr.plugin.id + '"]') ? '' : T(' (choose a repository to see it)', ' (choisissez un dépôt pour le voir)'))),
      h('div', { class: 'row' }, h('span', { class: 'grow' }), tr.i > 0 ? btn(T('Back', 'Retour'), () => { tr.i--; tourStep(); }, { small: true, kind: 'quiet' }) : null,
        tr.i < tr.steps.length - 1 ? btn(T('Next', 'Suivant'), () => { tr.i++; tourStep(); }, { small: true, kind: 'primary' }) : btn(T('Done', 'Terminé'), end, { small: true, kind: 'primary' })));
  }

  function pluginsRepoCard() {
    const p = S.pluginsRepo;
    if (!p || p.error) return null;
    const forgeState = p.forge.exists === null ? state(T('forge not checked', 'forge non vérifiée'), 'off') : p.forge.exists ? state(T('on ', 'sur ') + p.forge.label + (p.forge.private ? T(' (private)', ' (privé)') : ''), p.forge.private ? 'warn' : 'ok') : state(T('missing on ', 'absent sur ') + (p.forge.label || T('the forge', 'la forge')), 'warn');
    const cloneState = state(p.cloned ? T('cloned', 'cloné') : p.listed ? T('listed, not cloned', 'listé, non cloné') : T('not in repos.txt', 'absent de repos.txt'), p.cloned ? 'ok' : 'warn');
    const behind = p.plugins.filter(x => x.published !== x.version);
    const upToDate = p.cloned && p.changes === 0 && !behind.length;
    const upState = !p.cloned ? null : state(upToDate ? T('up to date', 'à jour') : (p.changes || 0) + T(' file(s) to write', ' fichier(s) à écrire') + (behind.length ? ' · ' + behind.length + T(' version(s) to publish', ' version(s) à publier') : ''), upToDate ? 'ok' : 'warn');
    const label = p.forge.exists === false ? T('Create on the forge and write', 'Créer sur la forge et écrire') : !p.cloned ? T('Clone and write', 'Cloner et écrire') : upToDate ? T('Write again', 'Réécrire') : T('Update the plugins repository', 'Mettre à jour le dépôt des plugins');
    return panel({ title: T('Public repository of the plugins', 'Dépôt public des plugins'), sub: p.plugins.length + T(' plugin(s) → ', ' plugin(s) → ') + p.name + (p.updated ? ' · ' + ago(p.updated) : ''),
      actions: [btn('', () => post('plugin:repo'), { icon: 'refresh', kind: 'quiet', small: true, title: T('Check on the forge', 'Vérifier sur la forge') }), p.forge.url ? btn('', () => post('open:url', { url: p.forge.url }), { icon: 'external', kind: 'quiet', small: true, title: p.forge.url }) : null, p.cloned ? btn(T('Open', 'Ouvrir'), () => repo?.openByName(p.name, 'source'), { small: true }) : null, btn(label, () => post('plugin:publish'), { icon: 'upload', kind: upToDate ? '' : 'primary', small: true })] },
      h('div', { class: 'panel-b stack sm' },
        h('div', { class: 'row' }, forgeState, cloneState, upState, p.forge.error ? h('span', { class: 'faint small ellipsis' }, p.forge.error) : null),
        h('div', { class: 'row' }, ...p.plugins.map(x => tag(x.id + ' ' + x.version + (x.published && x.published !== x.version ? ' (' + x.published + T(' published', ' publié') + ')' : !x.published && p.cloned ? T(' · new', ' · nouveau') : '')))),
        p.stale.length ? note(T('Changed since they were published, with the same version: ', 'Modifiés depuis leur publication, avec la même version : ') + p.stale.join(', ') + T('. Writing offers to raise their version.', '. L’écriture propose de monter leur version.'), 'warn') : null,
        h('span', { class: 'faint small' }, T('Each plugin goes to plugins/<id>/ with catalog.json (versions, SHA-256). The repository is managed like the others: review, commit, versions. Elsewhere: corral plugin install <url>#plugins/<id>.', 'Chaque plugin va dans plugins/<id>/ avec catalog.json (versions, SHA-256). Le dépôt se gère comme les autres : relecture, commit, versions. Ailleurs : corral plugin install <url>#plugins/<id>.'))));
  }
  function pluginsScreen() {
    S.pluginTab ||= 'plugins';
    const tabsRow = segmented([{ id: 'plugins', label: T('Plugins', 'Plugins') }, { id: 'connectors', label: T('Connectors', 'Connecteurs') }], S.pluginTab, v => { S.pluginTab = v; if (v === 'connectors') { post('connector:list'); post('plugin:list'); } render(); });
    if (S.pluginTab === 'connectors') return h('div', { class: 'stack' }, h('div', { class: 'toolbar' }, tabsRow, h('span', { class: 'grow' }), btn('', () => post('connector:list'), { icon: 'refresh', kind: 'quiet', title: t('refresh') })), connectorsView());
    const list = S.plugins?.items;
    const res = S.pluginResult;
    const resPlugin = res && list?.find(p => p.id === res.id);
    const resultPanel = res ? panel({ title: (resPlugin?.name || res.id) + ' · ' + ((resPlugin?.commands || []).find(c => c.id === res.command)?.title || res.command), actions: [pluginBadge(resPlugin?.name || res.id), btn('', () => { S.pluginResult = null; render(); }, { icon: 'x', kind: 'quiet', small: true, title: t('close') })] },
      res.running && !res.value ? empty('play', T('Running…', 'En cours…'), T('The output also goes to the terminal at the bottom.', 'La sortie va aussi dans le terminal en bas.')) : res.value?.rows?.length ? rows(...res.value.rows.map(r => row({ icon: r.state === 'ok' ? 'check' : r.state === 'bad' ? 'warn' : r.state === 'warn' ? 'info' : 'dot', title: r.name, sub: [r.status ? state(r.status, r.state || '') : null, r.detail ? h('span', { class: 'mono ellipsis' }, r.detail) : null] }))) : h('p', { class: 'muted', style: 'padding:14px;margin:0' }, T('Done: see the terminal for the details.', 'Terminé : voir le terminal pour le détail.'))) : null;
    return h('div', { class: 'stack' },
      h('div', { class: 'toolbar' },
        tabsRow,
        btn(T('New plugin', 'Nouveau plugin'), () => post('plugin:new'), { icon: 'plus', kind: 'primary' }),
        btn(T('Install', 'Installer'), () => post('plugin:install'), { icon: 'download' }),
        btn(T('Update the library', 'Mettre à jour la bibliothèque'), () => post('plugin:library'), { icon: 'refresh', title: T('The public repository of plugins (corral.pluginsRepository), cached on this computer', 'Le dépôt public des plugins (corral.pluginsRepository), en cache sur cet ordinateur') }),
        h('span', { class: 'grow' }),
        list?.length ? btn(S.pluginOpen.size ? T('Fold all', 'Tout replier') : T('Unfold all', 'Tout déplier'), () => { if (S.pluginOpen.size) { for (const p of list) S.pluginFolded.add(p.id); S.pluginOpen.clear(); } else { for (const p of list) S.pluginOpen.add(p.id); S.pluginFolded.clear(); } render(); }, { icon: S.pluginOpen.size ? 'chevron' : 'chevronDown', kind: 'quiet' }) : null,
        btn(T('Publish the plugins', 'Publier les plugins'), () => post('plugin:publish'), { icon: 'upload', title: T('Into the public repository of plugins (corral.plugins)', 'Dans le dépôt public des plugins (corral.plugins)') }),
        btn('', () => post('plugin:list'), { icon: 'refresh', kind: 'quiet', title: t('refresh') })),
      note(T('Plugins add commands to Corral through its API. They come from the library (the corral.plugins clone of the workspace, else the public repository cached on this computer) and from the starter folder; none ships inside the extension, so an update of Corral never asks to approve them again. corral.plugins.json, in the starter folder, records which ones are enabled and the SHA-256 of their files: the whole fleet runs the same plugins, and a plugin whose files changed waits for a new approval, unless it is a new version of the library exactly as published that asks for no new permission (CORRAL_PLUGINS_AUTO_UPDATE=false in corral.env asks every time). Each command runs in its own process.', 'Les plugins ajoutent des commandes à Corral par son API. Ils viennent de la bibliothèque (le clone corral.plugins de l’espace de travail, sinon le dépôt public en cache sur cet ordinateur) et du dossier de départ ; aucun n’est livré dans l’extension, donc une mise à jour de Corral ne redemande jamais leur approbation. corral.plugins.json, dans le dossier de départ, note lesquels sont activés et le SHA-256 de leurs fichiers : toute la flotte lance les mêmes plugins, et un plugin dont les fichiers ont changé attend une nouvelle approbation, sauf une nouvelle version de la bibliothèque identique à sa publication et sans nouvelle permission (CORRAL_PLUGINS_AUTO_UPDATE=false dans corral.env demande à chaque fois). Chaque commande tourne dans son propre processus.')),
      pluginsRepoCard(),
      resultPanel,
      !list ? panel({}, empty('layers', t('loading'), '')) : !list.length ? panel({}, empty('layers', T('No plugin', 'Aucun plugin'), T('Write one, or install one from a Git repository.', 'Écrivez-en un, ou installez-en un depuis un dépôt Git.'))) :
        h('div', { class: 'stack' }, ...list.map(p => {
          const [label, tone] = PLUGIN_STATE[p.state] || [p.state, ''];
          // folded by default: name, state and actions in one line; unfolded when it needs a decision or is in a tour
          const open = S.pluginOpen.has(p.id) || (!S.pluginFolded.has(p.id) && (p.problems?.length > 0 || p.state === 'approve' || S.tour?.plugin?.id === p.id));
          const toggle = () => { if (open) { S.pluginOpen.delete(p.id); S.pluginFolded.add(p.id); } else { S.pluginOpen.add(p.id); S.pluginFolded.delete(p.id); } render(); };
          const card = panel({ title: p.name, sub: p.version + ' · ' + (p.origin === 'library' ? T('library', 'bibliothèque') : T('starter folder', 'dossier de départ')) + (p.source?.git ? ' · ' + p.source.git : ''), cls: 'plugin-card' + (open ? ' open' : ''),
            actions: [btn('', toggle, { icon: open ? 'chevronDown' : 'chevron', kind: 'quiet', small: true, title: open ? T('Fold', 'Replier') : T('Unfold', 'Déplier') }), state(label + (p.state === 'approve' && p.why ? ' (' + (p.why === 'not the published files' ? T('not the published files', 'pas les fichiers publiés') : p.why.replace('new permissions', T('new permissions', 'nouvelles permissions'))) + ')' : ''), tone), p.state === 'enabled' ? btn(T('Disable', 'Désactiver'), () => post('plugin:disable', { id: p.id }), { small: true }) : (p.state === 'disabled' || p.state === 'approve') ? btn(p.state === 'approve' ? T('Approve', 'Approuver') : T('Enable', 'Activer'), () => post('plugin:enable', { id: p.id }), { small: true, kind: 'primary' }) : null, btn('', () => post('plugin:open', { id: p.id }), { icon: 'edit', kind: 'quiet', small: true, title: T('Open', 'Ouvrir') }), p.origin === 'starter' ? btn('', () => post('plugin:remove', { id: p.id }), { icon: 'trash', kind: 'quiet', small: true, title: T('Remove (kept in the backups)', 'Retirer (gardé dans les sauvegardes)') }) : null] },
            h('div', { class: 'panel-b stack sm' },
              p.description ? h('p', { class: 'muted', style: 'margin:0' }, p.description) : null,
              p.problems?.length ? note(p.problems.join(' · '), 'bad') : null,
              h('div', { class: 'row' }, h('span', { class: 'small faint' }, T('May use: ', 'Peut utiliser : ')), ...(p.permissions.length ? p.permissions.map(x => tag(PERMISSION_LABEL[x] || x)) : [h('span', { class: 'small faint' }, T('nothing beyond its output', 'rien d’autre que sa sortie'))]))),
            p.commands.some(c => !c.hidden) ? rows(...p.commands.filter(c => !c.hidden).map(c => row({ icon: 'play', title: c.title, sub: [c.description ? h('span', { class: 'ellipsis' }, c.description) : null, h('code', { class: 'faint' }, 'corral plugin run ' + p.id + ' ' + c.id)], actions: [btn(T('Run', 'Lancer'), () => runPluginCommand(p, c), { small: true, disabled: p.state !== 'enabled' })] }))) : null);
          if (!open) [...card.children].slice(1).forEach(x => x.remove());
          card.dataset.plugin = p.id;
          const head = card.querySelector('.panel-h');
          if (head) { head.classList.add('click'); head.onclick = e => { if (!e.target.closest('button')) toggle(); }; }
          return card;
        })));
  }

  // ---- assistant ------------------------------------------------------------------------------------------------------
  const aiMd = window.markdownit ? window.markdownit({ html: false, linkify: true, breaks: true }) : null;
  function aiSend(text) {
    const value = (text ?? S.aiDraft ?? '').trim();
    if (!value || S.aiRunning) return;
    post('ai:send', { text: value, attachments: (S.aiFiles || []).map(f => ({ path: f.path })), repo: repo?.selected() || '', context: S.aiContext !== false });
    S.aiDraft = ''; S.aiFiles = []; S.aiRunning = true;
    render();
  }
  function assistantScreen() {
    const a = S.ai;
    const view = S.aiView || [];
    const bubble = v => {
      if (v.role === 'user') return h('div', { class: 'ai-msg user' }, h('div', { class: 'ai-text' }, v.text), v.attachments?.length ? h('div', { class: 'ai-files' }, ...v.attachments.map(n => tag(n))) : null);
      if (v.role === 'tool') return h('details', { class: 'ai-tool ' + (v.state || '') }, h('summary', null, ic(v.state === 'running' ? 'refresh' : v.state === 'bad' ? 'warn' : 'check'), h('code', null, v.name === 'corral' ? 'corral ' + (v.args?.line || '') : v.name + ' ' + JSON.stringify(v.args || {}).slice(0, 120))), v.result ? h('pre', null, v.result) : null);
      if (v.role === 'error') return note(v.text, 'bad');
      const el = h('div', { class: 'ai-text md' });
      if (aiMd) el.innerHTML = aiMd.render(v.text || ''); else el.textContent = v.text;
      return h('div', { class: 'ai-msg assistant' }, el);
    };
    const SUGGEST = [T('Where does the fleet stand?', 'Où en est la flotte ?'), T('Which repositories are not conform, and why?', 'Quels dépôts ne sont pas conformes, et pourquoi ?'), T('What changed since the last release of the current repository?', 'Qu’est-ce qui a changé depuis la dernière version du dépôt courant ?'), T('Set up my work environment for this repository', 'Mets en place mon environnement de travail pour ce dépôt')];
    const log = h('div', { class: 'ai-log', id: 'ai-log' }, view.length ? view.map(bubble) : h('div', { class: 'ai-empty' }, ic('sparkles'), h('h3', null, T('Ask Corral', 'Demandez à Corral')), h('p', { class: 'muted' }, T('The assistant knows the workspace and the commands of Corral, and acts with them; what changes something waits for your confirmation.', 'L’assistant connaît l’espace de travail et les commandes de Corral, et agit avec ; ce qui modifie quelque chose attend votre confirmation.')), h('div', { class: 'ai-suggest' }, ...SUGGEST.map(s => btn(s, () => aiSend(s), { small: true })))),
      S.aiRunning ? h('div', { class: 'ai-thinking' }, h('span', { class: 'dot-pulse' }), T('Working…', 'En cours…')) : null);
    const input = h('textarea', { class: 'input ai-input', id: 'ai-input', rows: 3, placeholder: a?.hasKey ? T('Ask, or describe a task (Enter to send, Shift+Enter for a new line)', 'Une question ou une tâche (Entrée pour envoyer, Maj+Entrée pour une ligne)') : T('Set the key of the provider first (on the right).', 'Définissez d’abord la clé du fournisseur (à droite).'), oninput: e => { S.aiDraft = e.target.value; }, onkeydown: e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); aiSend(e.target.value); } } });
    input.value = S.aiDraft || '';
    const files = S.aiFiles || [];
    const composer = h('div', { class: 'ai-composer' },
      files.length ? h('div', { class: 'ai-files' }, ...files.map(f => h('span', { class: 'tag' }, f.name, h('button', { class: 'link', title: t('close'), onclick: () => { S.aiFiles = files.filter(x => x !== f); render(); } }, '×')))) : null,
      input,
      h('div', { class: 'row' },
        btn(T('Attach', 'Joindre'), () => post('ai:attach'), { icon: 'plus', small: true, kind: 'quiet' }),
        btn(T('Project files', 'Fichiers du projet'), () => post('ai:reference', { repo: repo?.selected() || '' }), { icon: 'docs', small: true, kind: 'quiet' }),
        h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: S.aiContext !== false, onchange: e => { S.aiContext = e.target.checked; } }), h('span', null, T('Corral context', 'Contexte Corral'))),
        h('span', { class: 'grow' }),
        btn(T('Send', 'Envoyer'), () => aiSend(), { icon: 'sparkles', kind: 'primary', disabled: S.aiRunning || !a?.hasKey })));
    const models = a ? [...new Set([...(a.models?.[a.provider] || []), a.model].filter(Boolean))] : [];
    const side = h('div', { class: 'stack' },
      panel({ title: T('Model', 'Modèle'), sub: a ? a.label : '' }, h('div', { class: 'panel-b stack sm' },
        a ? field(T('Provider', 'Fournisseur'), h('select', { class: 'input', id: 'ai-provider', onchange: e => { const m = a.models?.[e.target.value]?.[0] || ''; post('ai:model', { provider: e.target.value, model: m }); } }, ...a.providers.map(p => h('option', { value: p.id, selected: p.id === a.provider }, p.label)))) : null,
        a ? field(T('Model', 'Modèle'), h('select', { class: 'input', onchange: async e => { let m = e.target.value; if (m === '+') { const r = await ask({ title: T('Model', 'Modèle'), fields: [{ id: 'm', label: T('Model id', 'Identifiant du modèle'), mono: true, required: true }] }); if (!r) return render(); m = r.m; } post('ai:model', { provider: a.provider, model: m }); } }, ...models.map(m => h('option', { value: m, selected: m === a.model }, m)), h('option', { value: '+' }, T('Another model…', 'Autre modèle…')))) : null,
        a ? h('div', { class: 'row' }, state(a.hasKey ? T('key: ', 'clé : ') + a.keySource : T('no key', 'pas de clé'), a.hasKey ? 'ok' : 'warn'), h('span', { class: 'grow' }), btn(a.hasKey ? T('Change the key', 'Changer la clé') : T('Set the key', 'Définir la clé'), () => post('ai:key'), { small: true, icon: 'key' })) : h('p', { class: 'muted' }, t('loading')),
        a?.keyGet ? getLink(a.keyGet, T('Get a key of ', 'Obtenir une clé ') + a.label) : null,
        h('p', { class: 'small faint', style: 'margin:0' }, T('Provider and model: corral.ai.json. Address: CORRAL_AI_URL. The key stays in VS Code.', 'Fournisseur et modèle : corral.ai.json. Adresse : CORRAL_AI_URL. La clé reste dans VS Code.')))),
      panel({ title: 'Skills', sub: a?.skills?.length ? String(a.skills.length) : '', actions: [btn(T('New', 'Nouveau'), async () => { const r = await ask({ title: T('New skill', 'Nouveau skill'), fields: [{ id: 'where', label: T('Where', 'Où'), type: 'select', value: '', options: [{ value: '', label: T('Starter folder (whole fleet)', 'Dossier de départ (toute la flotte)') }, ...((S.fleet?.repos || []).filter(r => r.cloned).map(r => ({ value: r.name, label: r.name })))] }] }); if (r) post('skill:new', { repo: r.where || '' }); }, { small: true, icon: 'plus' })] },
        a?.skills?.length ? rows(...a.skills.map(x => row({ icon: 'sparkles', title: x.name, onTitle: () => post('skill:open', { file: x.file }), sub: [h('span', { class: 'mono' }, x.scope), h('span', { class: 'ellipsis' }, x.description)] }))) : h('p', { class: 'muted small', style: 'padding:12px 14px;margin:0' }, T('Instructions for language models, kept in .claude/skills/ of a repository: the assistant loads them when they apply.', 'Des instructions pour modèles de langage, gardées dans .claude/skills/ d’un dépôt : l’assistant les charge quand elles s’appliquent.'))),
      btn(T('New conversation', 'Nouvelle conversation'), () => { S.aiFiles = []; post('ai:reset'); }, { icon: 'refresh', kind: 'quiet', disabled: S.aiRunning }));
    return h('div', { class: 'ai-layout' }, h('div', { class: 'ai-main' }, log, composer), side);
  }

  function outputsScreen() {
    const o = S.outputs;
    if (!S.fleet?.where) return noStarter();
    if (!o) return panel({}, empty('download', t('loading'), ''));
    const size = n => n < 1024 ? n + ' o' : n < 1048576 ? Math.round(n / 1024) + ' Ko' : (n / 1048576).toFixed(1) + ' Mo';
    const label = { docs: T('Consolidated documentation', 'Documentation consolidée'), reports: T('Reports', 'Rapports'), backups: T('Backups', 'Sauvegardes'), sketches: T('Notes', 'Notes'), security: T('Security', 'Sécurité'), state: T('State', 'État') };
    return h('div', { class: 'stack' },
      h('div', { class: 'toolbar' }, h('span', { class: 'mono muted small ellipsis grow' }, o.root), btn(T('Show the folder', 'Afficher le dossier'), () => post('out:reveal', { path: o.root + '/docs' }), { icon: 'folder' }), btn('', () => post('out:list'), { icon: 'refresh', kind: 'quiet', title: t('refresh') })),
      note(T('Everything Corral generates goes here, outside the repositories: browse it, zip it, share it. Secrets never do.', 'Tout ce que Corral génère arrive ici, hors des dépôts : à parcourir, zipper, partager. Jamais de secrets.')),
      ...o.kinds.filter(k => k.entries.length || k.kind === 'docs' || k.kind === 'reports').map(k => panel({ title: label[k.kind] || k.kind, sub: k.entries.length ? String(k.entries.length) : '' },
        k.entries.length ? rows(...k.entries.slice(0, 40).map(e => row({
          icon: e.dir ? 'folder' : e.name.endsWith('.md') ? 'docs' : 'dot', title: e.name, mono: !e.dir,
          sub: [h('span', null, ago(e.mtime)), e.dir ? null : h('span', null, size(e.size))],
          actions: k.kind === 'docs' && e.dir ? [btn('HTML', () => post('out:open', { path: e.path + '/README.html' }), { small: true }), btn('Markdown', () => post('out:open', { path: e.path + '/README.md' }), { small: true, kind: 'quiet' }), btn('', () => post('out:reveal', { path: e.path + '/README.md' }), { icon: 'folder', kind: 'quiet', small: true, title: T('Show', 'Afficher') })] : [btn(T('Open', 'Ouvrir'), () => post('out:open', { path: e.path }), { small: true, disabled: e.dir }), btn('', () => post('out:reveal', { path: e.path }), { icon: 'folder', kind: 'quiet', small: true, title: T('Show', 'Afficher') })],
        }))) : h('p', { class: 'muted', style: 'padding:14px;margin:0' }, k.kind === 'docs' ? T('Nothing yet: Documents → Consolidated documentation.', 'Rien pour l’instant : Documents → Documentation consolidée.') : T('Nothing yet.', 'Rien pour l’instant.')))));
  }

  // ---- watch: the pipelines and the pull requests of the fleet (core/monitor.cjs) ---------------------------------------
  const PHONE = () => window.corralPhone || null;
  function readWatch(force) {
    const w = S.watch ||= { rows: new Map(), at: 0, busy: false, acting: new Set(), machine: null };
    if (w.busy && Date.now() - w.asked < 120000) return;
    if (!force && Date.now() - w.at < 20000) return;
    w.busy = true; w.asked = Date.now(); post('watch:list');
  }
  // read again while it is looked at; nothing runs behind a hidden screen
  setInterval(() => { if (S.screen === 'watch' && document.visibilityState === 'visible' && Date.now() - (S.watch?.at || 0) > 120000) { readWatch(); render(); } }, 15000);
  function watchScreen() {
    const w = S.watch || { rows: new Map(), acting: new Set() };
    const all = [...w.rows.values()].sort((a, b) => a.repo.localeCompare(b.repo));
    const of = s => all.filter(r => r.state === s), prs = all.flatMap(r => r.prs.map(p => ({ ...p, repo: r.repo })));
    const act = (r, action, id, title, extra = {}) => { const key = [r, action, id].join('|'); return { busy: w.acting.has(key), run: () => { w.acting.add(key); render(); post('watch:act', { repo: r, action, id, title, key, ...extra }); } }; };
    const button = (label, a, icon, kind = '') => btn(label, a.run, { icon, small: true, kind, busy: a.busy });
    const out = url => (url ? btn('', () => post('open:url', { url }), { icon: 'external', small: true, kind: 'quiet', title: T('Open on the forge', 'Ouvrir sur la forge') }) : null);
    const WORD = { failed: [T('failed', 'en échec'), 'bad'], running: [T('running', 'en cours'), 'run'], passed: [T('passed', 'réussi'), 'ok'], other: [T('ended', 'terminé'), ''], none: [T('no run', 'aucun run'), ''] };
    const runRow = (r, x) => row({ icon: 'ci', title: r.repo + ' · ' + x.name, sub: [state(...WORD[x.state]), x.branch ? h('code', null, x.branch) : null, x.at ? ago(x.at) : null, x.title && x.title !== x.name ? h('span', { class: 'ellipsis' }, x.title) : null],
      actions: [x.state === 'running' ? button(T('Cancel', 'Annuler'), act(r.repo, 'cancel', x.id, x.name + ' · ' + x.branch), 'x') : x.state === 'failed' || x.state === 'other' ? button(T('Run again', 'Relancer'), act(r.repo, 'rerun', x.id, x.name + ' · ' + x.branch), 'refresh') : null, out(x.url)] });
    const count = (n, label, tone) => h('div', { class: 'watch-n ' + (n ? tone : '') }, h('strong', null, String(n)), h('span', { class: 'muted small' }, label));
    const m = w.machine, gb = x => (x / 1073741824).toFixed(1);
    const failing = of('failed').flatMap(r => r.runs.filter(x => x.state === 'failed').map(x => [r, x])), running = all.flatMap(r => r.runs.filter(x => x.state === 'running').map(x => [r, x]));
    const calm = all.filter(r => ['passed', 'none'].includes(r.state));
    return h('div', { class: 'stack' },
      h('div', { class: 'watch-top' }, count(of('failed').length, T('failed', 'en échec'), 'bad'), count(running.length, T('running', 'en cours'), 'run'), count(prs.length, T('to merge', 'à fusionner'), 'warn'), count(of('passed').length, T('passed', 'réussis'), 'ok'),
        h('span', { class: 'grow' }), btn(T('Refresh', 'Actualiser'), () => { readWatch(true); render(); }, { icon: 'refresh', busy: w.busy })),
      w.error ? note(w.error, 'warn') : null,
      !all.length ? (w.busy ? empty('eye', T('Reading the forges…', 'Lecture des forges…'), '') : w.error ? null : empty('eye', T('No clone to watch yet', 'Aucun clone à surveiller'), T('Clone the repositories of repos.txt first.', 'Clonez d’abord les dépôts de repos.txt.'))) : null,
      failing.length ? panel({ title: T('To fix', 'À corriger') }, rows(...failing.map(x => runRow(...x)))) : null,
      running.length ? panel({ title: T('Running', 'En cours') }, rows(...running.map(x => runRow(...x)))) : null,
      prs.length ? panel({ title: 'Pull requests' }, rows(...prs.map(p => row({ icon: 'pr', title: p.repo + ' #' + p.number, sub: [p.draft ? tag(T('draft', 'brouillon')) : p.checks === 'none' ? null : state(...WORD[p.checks]), h('span', null, p.title), h('code', null, p.branch + ' → ' + p.into)],
        actions: [p.draft ? null : button(T('Merge', 'Fusionner'), act(p.repo, 'merge', p.number, '#' + p.number + ' ' + p.title + (p.checks === 'passed' ? '' : '\n' + T('Its checks have not all passed.', 'Ses contrôles ne sont pas tous passés.')), { sha: p.sha }), 'check', p.checks === 'passed' ? 'primary' : ''), out(p.url)] })))) : null,
      calm.length ? panel({ title: T('Nothing to do', 'Rien à faire'), sub: String(calm.length) }, rows(...calm.map(r => (r.runs[0] ? runRow(r, r.runs[0]) : row({ icon: 'ci', title: r.repo, sub: [state(...WORD.none)] }))))) : null,
      of('error').length ? panel({ title: T('Not read', 'Non lus') }, rows(...of('error').map(r => row({ icon: 'warn', title: r.repo, sub: [r.error] })))) : null,
      m ? panel({ title: T('Computer', 'Ordinateur'), sub: m.name }, h('div', { class: 'panel-b watch-pc' },
        h('span', null, m.system), h('span', null, T('Corral ', 'Corral ') + m.corral), h('span', null, T('memory ', 'mémoire ') + gb(m.memory[0]) + ' / ' + gb(m.memory[1]) + T(' GB', ' Go')), m.load ? h('span', null, T('load ', 'charge ') + m.load.toFixed(1) + ' / ' + m.cpus) : null, h('span', null, T('on for ', 'allumé depuis ') + (m.uptime > 172800 ? Math.round(m.uptime / 86400) + T(' days', ' jours') : Math.round(m.uptime / 3600) + ' h')))) : null);
  }

  // ---- phone: reaching this Corral from a phone (core/mobile.cjs) -----------------------------------------------------------
  function qrCode(qr) {
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 ' + qr.size + ' ' + qr.size); svg.setAttribute('class', 'qr'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'QR code'); svg.setAttribute('shape-rendering', 'crispEdges');
    p.setAttribute('d', qr.d); svg.append(p); return svg;
  }
  const WAYS = [
    ['tailscale', T('Tailscale (recommended)', 'Tailscale (conseillé)'), T('From anywhere, over a private network. Free app, on this computer and on the phone with the same account. Also works with the computer off.', 'De partout, par un réseau privé. Application gratuite, sur cet ordinateur et sur le téléphone avec le même compte. Marche aussi ordinateur éteint.')],
    ['cloudflare', T('My domain, through Cloudflare', 'Mon domaine, par Cloudflare'), T('From anywhere, with nothing to install on the phone. For a domain managed by Cloudflare (free). Cloudflare can read what goes through. Also works with the computer off.', 'De partout, sans rien installer sur le téléphone. Pour un domaine géré par Cloudflare (gratuit). Cloudflare peut lire ce qui passe. Marche aussi ordinateur éteint.')],
    ['address', T('My own address', 'Mon adresse'), T('An https address that already leads to this computer, or your own reverse proxy: its configuration is written for you. Whoever runs the way can read what goes through. Also works with the computer off.', 'Une adresse https qui mène déjà à cet ordinateur, ou votre proxy inverse : sa configuration est écrite pour vous. Qui gère le passage peut lire ce qui passe. Marche aussi ordinateur éteint.')],
    ['wifi', T('Same Wi-Fi', 'Même Wi-Fi'), T('Nothing to install. The phone warns once about the certificate of this computer. Only at home, and only with the computer on.', 'Rien à installer. Le téléphone avertit une fois pour le certificat de cet ordinateur. Seulement sur place, et ordinateur allumé.')],
  ];
  /** The synchronization between a computer and the Corral of a phone (core/syncer.cjs), the same on both. */
  function syncPanels() {
    const s = S.sync; if (!s) return [empty('sync', t('loading'), '')];
    const here = T('this device', 'cet appareil'), run = (type, extra) => { post(type, extra); };
    const pick = (label, m, kind = '') => btn(label, () => { S.syncAct = JSON.stringify(m); render(); run('sync:resolve', m); }, { small: true, kind, busy: S.syncAct === JSON.stringify(m), disabled: s.running });
    const files = l => l.slice(0, 6).join(', ') + (l.length > 6 ? ' +' + (l.length - 6) : '');
    const waits = s.repos.flatMap(r => (r.conflicts || []).map(c => {
      const m = how => ({ name: r.name, choice: { kind: c.kind, branch: c.branch, how } });
      return c.kind === 'branch'
        ? row({ icon: 'branch', title: (r.label || r.name) + ' · ' + c.branch, sub: [T('Commits on both sides.', 'Des commits des deux côtés.')], actions: [pick(T('Merge', 'Fusionner'), m('merge'), 'primary'), pick(T('Keep both', 'Garder les deux'), m('apart'))] })
        : row({ icon: 'source', title: r.label || r.name, sub: [T('The same lines changed on both sides: ', 'Les mêmes lignes modifiées des deux côtés : ') + files(c.files)], actions: [pick(T('Keep ', 'Garder ') + here, m('mine')), pick(T('Take ', 'Prendre ') + c.peerName, m('theirs')), pick(T('Merge, with marks', 'Fusionner, avec marques'), m('marks'))] });
    }));
    if (s.files?.env?.length) waits.push(row({ icon: 'env', title: 'corral.env', sub: [T('Different on both sides: ', 'Différent des deux côtés : ') + files(s.files.env)], actions: [pick(T('Keep ', 'Garder ') + here, { name: 'corral.env', choice: { how: 'mine' } }), pick(T('Take the computer', 'Prendre l’ordinateur'), { name: 'corral.env', choice: { how: 'theirs' } })] }));
    if (s.files?.vault) waits.push(row({ icon: 'lock', title: 'corral.vault', sub: [T('Changed on both sides. It is encrypted: one of the two is taken whole, the other one kept in the backups.', 'Modifié des deux côtés. Il est chiffré : l’un des deux est pris en entier, l’autre gardé dans les sauvegardes.')], actions: [pick(T('Keep ', 'Garder ') + here, { name: 'corral.vault', choice: { how: 'mine' } }), pick(T('Take the computer', 'Prendre l’ordinateur'), { name: 'corral.vault', choice: { how: 'theirs' } })] }));
    const WORK = { 'other branch': T('another branch is open there', 'une autre branche est ouverte là-bas'), busy: T('a merge is under way here', 'une fusion est en cours ici'), apart: T('branch kept apart', 'branche gardée à part') };
    const size = n => (n > 1e6 ? Math.round(n / 1e6) + T(' MB', ' Mo') : Math.max(1, Math.round(n / 1e3)) + T(' KB', ' Ko'));
    const chosen = S.syncPick ||= new Set();
    return [
      panel({ title: T('Synchronization', 'Synchronisation'), sub: s.running ? s.step || '…' : s.last ? T('last one ', 'dernière ') + ago(s.last) : T('never yet', 'jamais encore'), actions: [btn(T('Synchronize', 'Synchroniser'), () => run('sync:run'), { icon: 'sync', kind: 'primary', small: true, busy: s.running })] }, rows(
        s.direct ? row({ icon: 'server', title: s.direct.name, sub: [state(s.direct.reachable === null ? T('not checked', 'non vérifié') : s.direct.reachable ? T('reachable: direct', 'joignable : directe') : T('out of reach', 'hors de portée'), s.direct.reachable ? 'ok' : s.direct.reachable === false ? 'warn' : '')] }) : null,
        row({ icon: 'history', title: T('By itself', 'Automatique'), sub: [T('While Corral is open. What cannot be decided always waits for you.', 'Tant que Corral est ouvert. Ce qui ne peut pas être décidé vous attend toujours.')], actions: [h('select', { class: 'input', 'aria-label': T('By itself', 'Automatique'), onchange: e => run('sync:set', { auto: Number(e.target.value) }) }, ...[[0, T('No', 'Non')], [5, '5 min'], [15, '15 min'], [60, '1 h']].map(([v, l]) => h('option', { value: String(v), selected: s.auto === v }, l)))] }),
        row({ icon: 'globe', title: T('Through the forge', 'Par la forge'), sub: [T('When the two devices do not meet. Private repositories only, in hidden references: no branch, no pipeline. To turn on both devices. Neither corral.env nor the vault.', 'Quand les deux appareils ne se voient pas. Dépôts privés seulement, dans des références cachées : ni branche, ni pipeline. À activer sur les deux appareils. Ni corral.env, ni le coffre.')], actions: [btn(s.forge ? T('Turn off', 'Désactiver') : T('Turn on', 'Activer'), () => run('sync:set', { forge: !s.forge }), { small: true }), s.forge ? null : btn(T('Clean the forge', 'Nettoyer la forge'), async () => { if (await ask({ title: T('Remove the references of Corral from the forge?', 'Retirer de la forge les références de Corral ?'), text: T('Those of every device, in every repository here. Nothing else changes.', 'Celles de tous les appareils, dans chaque dépôt d’ici. Rien d’autre ne change.'), confirm: T('Remove', 'Retirer') })) run('sync:leave'); }, { small: true, kind: 'quiet' })] }))),
      s.error ? note(s.error, 'warn') : null,
      waits.length ? panel({ title: T('To choose', 'À choisir'), sub: T('Nothing was changed. What you replace is kept in the backups.', 'Rien n’a été modifié. Ce que vous remplacez est gardé dans les sauvegardes.') }, rows(...waits)) : null,
      s.missing?.length ? panel({ title: T('On the computer, not here', 'Sur l’ordinateur, pas ici'), sub: String(s.missing.length), actions: [btn(T('Copy here', 'Copier ici') + (chosen.size ? ' (' + chosen.size + ')' : ''), () => { run('sync:fetch', { names: chosen.size ? [...chosen] : s.missing.map(r => r.name) }); chosen.clear(); render(); }, { icon: 'download', kind: 'primary', small: true, busy: s.running })] },
        rows(...s.missing.map(r => row({ icon: h('input', { type: 'checkbox', checked: chosen.has(r.name), 'aria-label': r.name }), title: r.name, sub: [size(r.size) + (r.branch ? ' · ' + r.branch : '')], onclick: () => { chosen.has(r.name) ? chosen.delete(r.name) : chosen.add(r.name); render(); } })))) : null,
      s.repos.length ? panel({ title: T('Repositories', 'Dépôts') }, rows(...s.repos.map(r => row({ icon: r.name === '@starter' ? 'home' : 'folder', title: r.label || r.name, sub: [r.error ? state(r.error, 'bad') : r.conflicts?.length ? state(T('waits for your choice', 'attend votre choix'), 'warn') : r.skipped ? state(r.skipped, '') : state(T('in step', 'en phase'), 'ok'), WORK[r.work] && !r.error ? WORK[r.work] : null, r.at ? ago(r.at) : null] })))) : null,
      s.update ? note(T('The computer has Corral ', 'L’ordinateur a Corral ') + s.update + '.', '', btn(T('Update', 'Mettre à jour'), () => run('sync:update'), { icon: 'refresh', small: true })) : null,
    ];
  }
  /** The command that installs Corral on an Android phone, once asked and allowed. */
  function installPanel(phone) {
    const c = S.mobileCommand, until = c && new Date(c.until).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }), copy = () => (phone ? phone.copy(c.command) : navigator.clipboard.writeText(c.command).then(() => toast(T('Copied', 'Copié'), 'ok')));
    const step = (n, text, ...more) => h('div', { class: 'install-step' }, h('span', { class: 'step-n' }, String(n)), h('div', { class: 'stack xs grow' }, h('span', null, text), ...more));
    return panel({ title: T('Corral on the phone itself', 'Corral sur le téléphone lui-même'), sub: 'Android' }, h('div', { class: 'panel-b stack sm' },
      phone && !phone.android ? h('p', { class: 'muted' }, T('Not on an iPhone or an iPad: iOS lets no app run git or Node.js. This phone keeps driving the computer, and acting on the forge without it.', 'Pas sur iPhone ni iPad : iOS ne laisse aucune app lancer git ou Node.js. Ce téléphone continue de piloter l’ordinateur, et d’agir sur la forge sans lui.'))
        : [h('p', { class: 'muted' }, T('The whole workspace in the files of the phone: repositories, git, plugins, terminal, without the computer; and kept in step with it.', 'Tout l’espace de travail dans les fichiers du téléphone : dépôts, git, plugins, terminal, sans l’ordinateur ; et gardé en phase avec lui.')),
          !c ? h('div', { class: 'row' }, h('span', { class: 'grow faint small' }, T('Asks for your agreement on the computer.', 'Demande votre accord sur l’ordinateur.')), btn(T('Install', 'Installer'), () => { S.mobileBusy = true; render(); post('mobile:install'); }, { icon: 'download', kind: 'primary', busy: S.mobileBusy }))
            : [step(1, T('On the phone, install Termux from F-Droid (not from the Play Store).', 'Sur le téléphone, installez Termux depuis F-Droid (pas depuis le Play Store).'), h('div', null, btn('F-Droid · Termux', () => post('open:url', { url: 'https://f-droid.org/packages/com.termux/' }), { icon: 'external', small: true }))),
              phone ? step(2, T('Copy this command. It works once, until ', 'Copiez cette commande. Elle sert une fois, jusqu’à ') + until + '.', h('code', { class: 'ask-path' }, c.command), h('div', null, btn(T('Copy', 'Copier'), copy, { icon: 'copy', kind: 'primary', small: true })))
                : step(2, T('Scan with the camera of the phone: the command shows there, with a button to copy it. Once, until ', 'Scannez avec l’appareil photo du téléphone : la commande s’y affiche, avec un bouton pour la copier. Une fois, jusqu’à ') + until + '.', qrCode(c.qr), h('details', null, h('summary', { class: 'small' }, T('The command, to send another way', 'La commande, à envoyer autrement')), h('code', { class: 'ask-path' }, c.command), h('div', null, btn(T('Copy', 'Copier'), copy, { icon: 'copy', small: true })))),
              step(3, T('Paste it in Termux, then Enter. Corral opens in the browser.', 'Collez-la dans Termux, puis Entrée. Corral s’ouvre dans le navigateur.'))]]));
  }
  const SETUP = {
    install: [T('The program on this computer', 'Le programme sur cet ordinateur'), T('Its installer runs in the terminal, or its page opens. Answer its questions.', 'Son installateur se lance dans le terminal, ou sa page s’ouvre. Répondez à ses questions.')],
    connect: [T('Your Tailscale account', 'Votre compte Tailscale'), T('Sign in in the browser. Without an account, it is made there, free.', 'Connectez-vous dans le navigateur. Sans compte, il se crée là, gratuitement.')],
    sign: [T('Your Cloudflare account', 'Votre compte Cloudflare'), T('Sign in in the browser, then choose your domain.', 'Connectez-vous dans le navigateur, puis choisissez votre domaine.')],
    tunnel: [T('The tunnel and its DNS entry', 'Le tunnel et son entrée DNS'), T('Made by Corral. An entry that exists already is never replaced.', 'Créés par Corral. Une entrée qui existe déjà n’est jamais remplacée.')],
    on: [T('Open the access', 'Ouvrir l’accès'), T('The first time, Tailscale asks to allow HTTPS: one click on its page.', 'La première fois, Tailscale demande d’autoriser HTTPS : un clic sur sa page.'), T('The tunnel starts and stops with Corral.', 'Le tunnel démarre et s’arrête avec Corral.')],
  };
  /** Sets a way up by itself: each step ticked when it is done. */
  function setupSteps(way, host) {
    const s = S.mobile.setup?.way === way ? S.mobile.setup : null, steps = s?.steps?.length ? s.steps : (way === 'tailscale' ? ['install', 'connect', 'on'] : ['install', 'sign', 'tunnel', 'on']).map(x => [x, false]);
    return h('div', { class: 'stack sm' },
      ...steps.map(([id, done], i) => { const now = s?.running && s.step === id, [title, text, other] = SETUP[id];
        return h('div', { class: 'install-step' }, h('span', { class: 'step-n' }, done ? ic('check') : String(i + 1)), h('div', { class: 'stack xs grow' }, h('strong', null, title, now ? ' …' : ''), done ? null : h('span', { class: 'muted small' }, id === 'on' && way !== 'tailscale' ? other : text), now && s.waits ? h('span', { class: 'small' }, T('An administrator of the Tailscale network must accept this computer.', 'Un administrateur du réseau Tailscale doit accepter cet ordinateur.')) : null,
          now && s.link ? h('div', null, btn(T('Open the page', 'Ouvrir la page'), () => post('open:url', { url: s.link }), { icon: 'external', small: true })) : null)); }),
      s?.error ? note(s.error, 'bad') : null,
      h('div', { class: 'row' }, h('span', { class: 'faint small grow' }, s?.running ? T('Goes on by itself, step after step.', 'Continue tout seul, étape après étape.') : T('A phone enters with a code, and your agreement in VS Code.', 'Un téléphone entre avec un code, et votre accord dans VS Code.')),
        s?.running ? btn(T('Stop', 'Arrêter'), () => post('mobile:setup:stop'), { icon: 'stop' }) : btn(steps.slice(0, -1).every(x => x[1]) ? T('Turn on', 'Activer') : s?.error ? T('Start again', 'Relancer') : T('Set everything up', 'Tout configurer'), () => post('mobile:setup', { way, host: host?.() }), { icon: 'play', kind: 'primary' })));
  }
  /** Tailscale on the phone too: its app, by QR code. */
  function tailscalePhone(m) {
    const phones = m.setup?.way === 'tailscale' ? m.setup.phones || [] : [];
    return h('div', { class: 'panel-b row' }, ic(phones.length ? 'check' : 'info'), h('span', { class: 'grow small' }, phones.length ? T('Phones in your Tailscale network: ', 'Téléphones de votre réseau Tailscale : ') + phones.join(', ') + '.' : T('On the phone: the Tailscale app, signed in with the same account, before scanning.', 'Sur le téléphone : l’application Tailscale, connectée avec le même compte, avant de scanner.')),
      btn('Android', () => post('open:url', { url: 'https://play.google.com/store/apps/details?id=com.tailscale.ipn' }), { small: true, icon: 'external' }), btn('iPhone', () => post('open:url', { url: 'https://apps.apple.com/app/tailscale/id1470499037' }), { small: true, icon: 'external' }));
  }
  function proxyHelp(d) {
    const p = S.mobileProxy, copy = text => navigator.clipboard.writeText(text).then(() => toast(T('Copied', 'Copié'), 'ok'));
    return h('div', { class: 'stack sm' }, h('div', { class: 'row' }, h('span', { class: 'faint small grow' }, T('A reverse proxy on this computer: its configuration, ready to paste.', 'Un proxy inverse sur cet ordinateur : sa configuration, prête à coller.')), btn('Caddy · nginx', () => { let host = d.address.trim(); try { host = new URL(host).hostname; } catch { /* as typed */ } post('mobile:proxy', { host }); }, { small: true, icon: 'file' })),
      ...(p ? [['Caddy', p.caddy, T('It gets the certificate by itself.', 'Il obtient le certificat tout seul.')], ['nginx', p.nginx, T('Certificate by Let’s Encrypt (certbot), to adapt.', 'Certificat par Let’s Encrypt (certbot), à adapter.')]].map(([name, text, hint]) => h('div', { class: 'stack xs' }, h('div', { class: 'row' }, h('strong', { class: 'grow' }, name), btn(T('Copy', 'Copier'), () => copy(text), { small: true, icon: 'copy' })), h('pre', { class: 'proxy' }, text), h('span', { class: 'faint small' }, hint))) : []));
  }
  /** Same Wi-Fi, and no phone has got through yet: what may stand in the way. */
  function reachPanel(l) {
    const others = l.addresses.filter(ip => !l.address.includes('//' + ip + ':'));
    const fire = l.system === 'win32' ? row({ icon: 'shield', title: T('Firewall of Windows', 'Pare-feu de Windows'), sub: [l.firewall ? state(T('open for Corral: try again on the phone', 'ouvert pour Corral : réessayez sur le téléphone'), 'ok') : T('It blocks VS Code by default. Opens this port only, to the local network only; Windows asks for your agreement.', 'Il bloque VS Code par défaut. Ouvre ce port seulement, au réseau local seulement ; Windows demande votre accord.')], actions: [btn(T('Allow', 'Autoriser'), () => post('mobile:firewall'), { small: true, kind: l.firewall ? '' : 'primary' })] })
      : l.system === 'darwin' ? row({ icon: 'shield', title: T('Firewall of macOS', 'Pare-feu de macOS'), sub: [T('System Settings, Network, Firewall, Options: allow incoming connections for Visual Studio Code.', 'Réglages Système, Réseau, Coupe-feu, Options : autorisez les connexions entrantes pour Visual Studio Code.')] })
        : l.system === 'wsl' ? row({ icon: 'warn', title: 'WSL', sub: [T('VS Code works in WSL, whose network the phone does not see. Open the folder in VS Code on Windows, or go through Tailscale.', 'VS Code travaille dans WSL, dont le téléphone ne voit pas le réseau. Ouvrez le dossier dans VS Code sous Windows, ou passez par Tailscale.')] })
          : row({ icon: 'shield', title: T('Firewall', 'Pare-feu'), sub: ['sudo ufw allow ' + l.port + '/tcp · sudo firewall-cmd --add-port=' + l.port + '/tcp'] });
    return panel({ title: T('No phone has reached this computer yet', 'Aucun téléphone n’a encore atteint cet ordinateur'), sub: T('"Site unreachable" on the phone? In this order:', '« Site inaccessible » sur le téléphone ? Dans cet ordre :') }, rows(fire,
      others.length ? row({ icon: 'link', title: T('Another address', 'Une autre adresse'), sub: [T('This computer has several. The one shown is the most likely.', 'Cet ordinateur en a plusieurs. Celle affichée est la plus probable.')], actions: others.slice(0, 4).map(ip => btn(ip, () => post('mobile:lan', { ip }), { small: true })) }) : null,
      row({ icon: 'globe', title: T('The network', 'Le réseau'), sub: [T('The phone on the same Wi-Fi, not on mobile data, nor on a guest network: those keep devices apart. No VPN on either side.', 'Le téléphone sur le même Wi-Fi, pas en données mobiles, ni sur un réseau invité : ceux-là isolent les appareils. Pas de VPN, d’un côté comme de l’autre.')] }),
      row({ icon: 'plug', title: 'Tailscale', sub: [T('If nothing helps: it does without all this, and works away from home too.', 'Si rien n’y fait : il se passe de tout cela, et marche aussi loin de chez vous.')] })));
  }
  function mobileScreen() {
    const phone = PHONE();
    if (phone?.local) return h('div', { class: 'stack' }, ...syncPanels());
    if (phone) {
      const q = phone.queue(), on = phone.state === 'on';
      return h('div', { class: 'stack' },
        panel({ title: phone.computer || T('Computer', 'Ordinateur') }, rows(
          row({ icon: 'server', title: on ? T('Connected', 'Connecté') : T('Off or unreachable', 'Éteint ou injoignable'), sub: [state(on ? T('everything is available', 'tout est disponible') : phone.offline ? T('the forge answers directly', 'la forge répond directement') : T('last state known', 'dernier état connu'), on ? 'ok' : 'warn')] }),
          row({ icon: 'plug', title: T('With the computer off', 'Ordinateur éteint'), sub: [phone.offline ? T('Pipelines, pull requests, issues, versions and the plugins of the forge work from this phone. The rest can wait for the computer.', 'Pipelines, pull requests, tickets, versions et plugins de la forge marchent depuis ce téléphone. Le reste peut attendre l’ordinateur.') : T('Not allowed for this phone: turn it on in Corral on the computer, screen Phone.', 'Pas autorisé pour ce téléphone : activez-le dans Corral sur l’ordinateur, écran Téléphone.')] }),
          phone.installed() ? null : row({ icon: 'download', title: T('Install it', 'L’installer'), sub: [T('Browser menu, "Add to Home Screen": full screen, and there with the computer off. On an iPhone, the installed app is paired with a code of its own.', 'Menu du navigateur, « Sur l’écran d’accueil » : plein écran, et là ordinateur éteint. Sur iPhone, l’app installée se relie avec un code à elle.')] }))),
        panel({ title: T('Waiting for the computer', 'En attente de l’ordinateur'), sub: q.length ? String(q.length) : '', actions: [q.length && on ? btn(T('Run', 'Lancer'), () => phone.run(), { icon: 'play', kind: 'primary', small: true }) : null].filter(Boolean) },
          q.length ? rows(...q.map(x => row({ icon: 'history', title: x.label, sub: [[x.repo, ago(x.at)].filter(Boolean).join(' · ')], actions: [btn('', () => phone.drop(x.id), { icon: 'trash', small: true, kind: 'quiet', title: T('Forget', 'Oublier') })] }))) : h('div', { class: 'panel-b muted' }, T('Nothing.', 'Rien.'))),
        installPanel(phone),
        h('div', { class: 'row' }, btn(T('Forget this computer', 'Oublier cet ordinateur'), () => phone.forget(), { icon: 'trash', kind: 'danger' })));
    }
    const m = S.mobile;
    if (!m) return empty('link', t('loading'), '');
    const d = S.mobileDraft ||= { via: m.via || 'tailscale', address: m.address || '', port: String(m.port) };
    const turnOn = async () => { S.mobileBusy = true; render(); post('mobile:on', { via: d.via, address: d.address, port: Number(d.port) }); };
    if (S.mobileCommand && S.mobileCommand.until < Date.now()) S.mobileCommand = null;
    const pair = S.mobileCommand ? null : m.pairing; // one QR code at a time
    return h('div', { class: 'stack' },
      m.problem && !m.setup?.running && m.problem !== m.setup?.error ? note(m.problem, 'bad', m.consent ? btn(T('Allow HTTPS', 'Autoriser HTTPS'), () => post('mobile:setup', { way: 'tailscale' }), { small: true, kind: 'primary' }) : null) : null,
      m.live ? panel({ title: T('Open for the phone', 'Ouvert au téléphone'), sub: WAYS.find(w => w[0] === m.live.via)?.[1], actions: [btn(T('Turn off', 'Désactiver'), () => { S.mobileBusy = true; render(); post('mobile:off'); }, { icon: 'stop', small: true, busy: S.mobileBusy })] },
        pair ? h('div', { class: 'panel-b pair' }, qrCode(pair.qr), h('div', { class: 'stack sm' }, h('strong', null, pair.waiting ? T('Answer the question of VS Code', 'Répondez à la question de VS Code') : T('Scan with the camera of the phone', 'Scannez avec l’appareil photo du téléphone')), h('p', { class: 'muted' }, T('or open ', 'ou ouvrez '), h('code', null, m.live.address), T(' and type', ' et tapez')), h('code', { class: 'pair-code' }, pair.code), h('p', { class: 'faint small' }, T('Works once, until ', 'Sert une fois, jusqu’à ') + new Date(pair.until).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }) + T('. VS Code then asks whether to allow this phone.', '. VS Code demande ensuite s’il faut autoriser ce téléphone.'))))
          : h('div', { class: 'panel-b row' }, h('code', null, m.live.address), h('span', { class: 'grow' }), btn(T('Pair a phone', 'Relier un téléphone'), () => { S.mobileCommand = null; post('mobile:pair'); }, { icon: 'plus', kind: 'primary' })))
        : panel({ title: T('Corral on the phone', 'Corral sur le téléphone'), sub: T('The same screens, on a phone, for the projects of this computer.', 'Les mêmes écrans, sur un téléphone, pour les projets de cet ordinateur.') },
          rows(...WAYS.map(([id, label, text]) => row({ icon: d.via === id ? 'check' : 'dot', title: label, sub: [text], cls: d.via === id ? 'on' : '', onclick: () => { d.via = id; render(); if (id !== 'address' && id !== 'wifi') post('mobile:look', { way: id }); } }))),
          h('div', { class: 'panel-b stack sm' },
            d.via === 'address' ? field(T('Address', 'Adresse'), h('input', { class: 'input', id: 'mobile-address', placeholder: 'https://corral.exemple.fr', value: d.address, oninput: e => { d.address = e.target.value; } }), T('The tunnel leads to http://127.0.0.1:', 'Le tunnel mène à http://127.0.0.1:') + d.port) : null,
            d.via === 'address' ? proxyHelp(d) : null,
            d.via === 'cloudflare' ? field(T('Name in your domain', 'Nom dans votre domaine'), h('input', { class: 'input', id: 'mobile-host', placeholder: 'corral.exemple.fr', value: d.host ??= m.host || '', oninput: e => { d.host = e.target.value; } }), T('Free: it must not be used by another site.', 'Libre : il ne doit pas servir à un autre site.')) : null,
            ['tailscale', 'cloudflare'].includes(d.via) ? setupSteps(d.via, () => d.host) : h('div', { class: 'row' }, h('span', { class: 'faint small grow' }, T('Off by default. A phone enters with a code, and your agreement in VS Code.', 'Désactivé par défaut. Un téléphone entre avec un code, et votre accord dans VS Code.')), btn(T('Turn on', 'Activer'), turnOn, { icon: 'check', kind: 'primary', busy: S.mobileBusy })))),
      m.live?.via === 'tailscale' ? panel({ title: T('On the phone', 'Sur le téléphone') }, tailscalePhone(m)) : null,
      m.live?.check === 'wait' ? note(T('Checking that the address leads here… A new one can take a minute.', 'Vérification que l’adresse mène bien ici… Une nouvelle peut prendre une minute.')) : m.live?.check === 'no' ? note(T('From this computer, this address does not lead to Corral. The phone will probably not reach it either: check the tunnel or the proxy, and the DNS entry.', 'Depuis cet ordinateur, cette adresse ne mène pas à Corral. Le téléphone ne l’atteindra sans doute pas non plus : vérifiez le tunnel ou le proxy, et l’entrée DNS.'), 'warn') : null,
      m.live?.via === 'wifi' && !m.live.reached ? reachPanel(m.live) : null,
      m.devices.length ? panel({ title: T('Phones', 'Téléphones'), sub: String(m.devices.length) }, rows(...m.devices.map(x => row({ icon: 'link', title: x.name, sub: [state(x.online ? T('connected', 'connecté') : T('seen ', 'vu ') + ago(x.seen), x.online ? 'ok' : ''), x.workspace ? tag(T('has the workspace', 'a l’espace de travail')) : x.offline ? tag(T('also with the computer off', 'aussi ordinateur éteint')) : null],
        actions: [x.workspace ? null : btn(x.offline ? T('Computer on only', 'Ordinateur allumé seulement') : T('Also with it off', 'Aussi ordinateur éteint'), async () => {
          if (!x.offline && !await ask({ title: x.name, text: T('This phone receives the forge tokens of the fleet, kept encrypted, to act on the forge by itself. If it is lost, revoke them on the forge.', 'Ce téléphone reçoit les jetons de forge de la flotte, gardés chiffrés, pour agir seul sur la forge. S’il est perdu, révoquez-les sur la forge.'), confirm: T('Allow', 'Autoriser') })) return;
          post('mobile:offline', { id: x.id, on: !x.offline }); }, { small: true }),
        btn(T('Remove', 'Retirer'), async () => { if (await ask({ title: T('Remove ', 'Retirer ') + x.name + ' ?', text: x.offline ? T('Its session ends now. It may have kept forge tokens: if it is lost, revoke them on the forge.', 'Sa session se ferme maintenant. Il a pu garder des jetons de forge : s’il est perdu, révoquez-les sur la forge.') : T('Its session ends now.', 'Sa session se ferme maintenant.'), confirm: T('Remove', 'Retirer'), danger: true })) post('mobile:unpair', { id: x.id }); }, { small: true, kind: 'danger', icon: 'trash' })] })))) : null,
      m.live ? installPanel(null) : null, ...(m.devices.some(x => x.workspace) || S.sync?.forge ? syncPanels() : []));
  }

  // ---- quick search ----------------------------------------------------------------------------------------------------------
  function openPalette() { S.palette = true; render(); setTimeout(() => document.getElementById('palette-q')?.focus(), 20); }
  function palette() {
    const q = h('input', { class: 'input', id: 'palette-q', placeholder: t('search.hint'), autocomplete: 'off' });
    const list = h('div', { class: 'palette-list' });
    let items = [], at = 0;
    const paint = () => {
      const v = q.value.toLowerCase();
      items = [
        ...SCREENS.filter(shown).filter(s => t('nav.' + s.id).toLowerCase().includes(v) || s.id.includes(v)).map(s => ({ icon: s.icon, label: t('nav.' + s.id), sub: t('desc.' + s.id), run: () => go(s.id) })),
        ...(repo?.repositories() || []).filter(r => r.name.toLowerCase().includes(v)).map(r => ({ icon: 'source', label: r.name, sub: t('repo.pick'), run: () => { repo.select(r.id); go('source'); } })),
        ...S.commands.filter(c => ('corral ' + c.words.join(' ')).includes(v) || c.text.toLowerCase().includes(v)).slice(0, 12).map(c => ({ icon: 'terminal', label: 'corral ' + c.words.join(' '), sub: c.text, run: () => { S.dock = true; keep(); render(); term.fill('corral ' + c.words.join(' ') + ' '); } })),
      ].slice(0, 30);
      at = Math.min(at, Math.max(0, items.length - 1));
      list.replaceChildren(...items.map((it, i) => h('button', { class: 'pal-item' + (i === at ? ' on' : ''), onclick: () => close(it) }, ic(it.icon), h('div', null, h('strong', null, it.label), h('small', null, it.sub)))));
      list.children[at]?.scrollIntoView({ block: 'nearest' });
    };
    const close = it => { S.palette = false; render(); it?.run(); };
    q.addEventListener('input', () => { at = 0; paint(); });
    q.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); at = Math.min(items.length - 1, at + 1); paint(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, at - 1); paint(); }
      else if (e.key === 'Enter') { e.preventDefault(); close(items[at]); }
      else if (e.key === 'Escape') close();
    });
    paint();
    return h('div', { class: 'overlay', onpointerdown: e => { if (e.target.classList.contains('overlay')) close(); } }, h('div', { class: 'floating dialog', role: 'dialog', 'aria-label': t('search') }, h('label', { class: 'search-field wide' }, ic('search'), q), list));
  }

  // ---- render ---------------------------------------------------------------------------------------------------------------
  function content() {
    let sc = screenOf(S.screen);
    if (!shown(sc)) { S.screen = 'home'; sc = screenOf('home'); }
    if (sc.repo) return repo ? repo.draw(sc.id) : empty('source', t('repo.none'), '');
    return ({ watch: watchScreen, mobile: mobileScreen, home: homeScreen, fleet: fleetScreen, conformity: conformityScreen, env: envScreen, vault: vaultScreen, terminal: terminalScreen, commands: commandsScreen, scripts: scriptsScreen, history: historyScreen, outputs: outputsScreen, plugins: pluginsScreen, assistant: assistantScreen, style: styleScreen })[sc.id]();
  }
  function render() {
    if (S.dragging) return; // the row under the finger stays; drawn again when it is let go
    const scroll = document.querySelector('.shell-body')?.scrollTop || 0;
    // the scroll of an open table or graph view, kept across renders (an action must not bring it back to the top)
    const tvScroll = document.querySelector('.tv-body')?.scrollTop || 0;
    // a rich text block keeps its DOM between renders: its caret is put back after
    const sel = window.getSelection();
    const keepEl = document.activeElement?.closest?.('[data-keep]') || null;
    const keepRange = keepEl && sel.rangeCount ? sel.getRangeAt(0) : null;
    closeFloating();
    repo?.beforeRender?.();
    const main = h('div', { class: 'main' }, topbar(), h('div', { class: 'progress' + (S.busy || repo?.busy() ? ' on' : '') }),
      h('div', { class: 'shell-body', id: 'content' }, h('div', { class: 'page' + (S.screen === 'terminal' ? ' full' : '') }, content())));
    if (S.dock && S.screen !== 'terminal') main.append(h('div', { class: 'dock' }, h('div', { class: 'dock-h' }, ic('terminal'), h('span', null, t('dock.title')), h('span', { class: 'grow' }), btn('', () => term.clear(), { icon: 'trash', kind: 'quiet', small: true, title: t('term.clear') }), btn('', () => { S.dock = false; keep(); render(); }, { icon: 'x', kind: 'quiet', small: true, title: t('close') })), term.el));
    // a window of its own for one view of a plugin: only that view, no navigation
    if (S.solo) {
      root.replaceChildren(S.table ? tableView(S.table) : S.graph ? graphView(S.graph) : S.pages ? pages.view(S.pages) : h('div', { class: 'empty' }, h('span', { class: 'spin' }), h('h3', null, S.solo.title)), toastBox);
      root.querySelector('.gv')?.classList.add('solo');
      if (S.pending?.size) root.append(pendingCards());
      const tb = root.querySelector('.tv-body'); if (tb && tvScroll) tb.scrollTop = tvScroll;
      return;
    }
    root.replaceChildren(h('div', { class: 'app' }, rail(), main), toastBox);
    if (keepEl?.isConnected) { keepEl.focus({ preventScroll: true }); if (keepRange) { sel.removeAllRanges(); sel.addRange(keepRange); } }
    if (S.palette) root.append(palette());
    if (S.graph) root.append(graphView(S.graph));
    if (S.table) root.append(tableView(S.table));
    if (S.pages) root.append(pages.view(S.pages));
    if (S.pending?.size) root.append(pendingCards());
    if (S.tour) { root.append(tourCard()); const id = S.tour.plugin.id; queueMicrotask(() => { const el = document.querySelector('[data-plugin="' + id + '"]'); if (el) el.classList.add('tour-glow'); }); }
    queueMicrotask(() => { const c = document.querySelector('.shell-body'); if (c) c.scrollTop = scroll; const tb = document.querySelector('.tv-body'); if (tb && tvScroll) tb.scrollTop = tvScroll; repo?.afterRender?.(); });
  }
  function renderKeepFocus() {
    const a = document.activeElement;
    const id = a?.id, start = a?.selectionStart, end = a?.selectionEnd;
    render();
    if (id) { const el = document.getElementById(id); if (el) { el.focus(); try { el.setSelectionRange(start, end); } catch { /* not a text field */ } } }
  }
  const typing = () => document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && document.activeElement.id;

  // ---- messages ----------------------------------------------------------------------------------------------------------------
  window.addEventListener('message', e => {
    const m = e.data;
    // after a git operation, the Starter band reads its state again (fetch, sync, commit, publish from any screen)
    if (m?.type === 'repo:changed' || m?.type === 'repo:done') { if (S.starterGit !== undefined && (S.screen === 'fleet' || m.starter)) { S.starterGit = undefined; render(); } }
    if (repo?.receive(m)) return;
    switch (m?.type) {
      case 'fleet': S.fleet = m; applyLook(m.appearance); typing() ? renderKeepFocus() : render(); break;
      case 'env': S.env = m; renderKeepFocus(); break;
      case 'mobile:proxy': S.mobileProxy = m; if (S.screen === 'mobile') render(); break;
      case 'mobile:command': S.mobileCommand = m; S.mobileBusy = false; if (S.screen === 'mobile') render(); break;
      case 'sync:state': S.sync = m; if (!m.running) S.syncAct = ''; if (S.screen === 'mobile') renderKeepFocus(); break;
      case 'mobile:state': { S.mobile = m; S.mobileBusy = false; const way = m.live ? m.live.via : S.mobileDraft?.via || m.via || 'tailscale'; if (S.screen === 'mobile' && !PHONE() && !m.setup && (way === 'tailscale' || (way === 'cloudflare' && !m.live)) && Date.now() - (S.mobileLook || 0) > 10000) { S.mobileLook = Date.now(); post('mobile:look', { way }); } if (S.screen === 'mobile') renderKeepFocus(); break; }
      case 'mobile:link': case 'mobile:queue': if (m.type === 'mobile:link' && m.state === 'on' && S.pages) pages.watch(S.pages); if (m.state === 'on' && S.watch) S.watch.at = 0; if (S.screen === 'mobile') render(); break;
      case 'watch:machine': if (S.watch) S.watch.machine = m.machine; break;
      case 'watch:row': { const w = S.watch ||= { rows: new Map(), acting: new Set() }; w.rows.set(m.row.repo, m.row); if (S.screen === 'watch') renderKeepFocus(); break; }
      case 'watch:done': S.watch?.acting.delete(m.key); if (S.screen === 'watch') render(); break;
      case 'watch': { const w = S.watch ||= { acting: new Set() }; Object.assign(w, { rows: m.rows.length || !m.error ? new Map(m.rows.map(r => [r.repo, r])) : w.rows || new Map(), at: m.at, busy: false, error: m.error || '', machine: m.machine }); if (S.screen === 'watch') renderKeepFocus(); break; }
      case 'busy': S.busy = m.busy; document.querySelector('.progress')?.classList.toggle('on', S.busy || !!repo?.busy()); break;
      case 'toast': toast(m.text, m.tone); if (m.tone === 'bad' && (S.mobileBusy || S.syncAct)) { S.mobileBusy = false; S.syncAct = ''; if (S.screen === 'mobile') render(); } break;
      case 'navigate': go(m.screen); break;
      case 'solo': {
        S.solo = { id: m.id, command: m.command, title: m.title };
        if (follows(m)) break;
        const v = m.value?.view;
        if (v?.kind === 'graph') S.graph = { ...newGraph(v, m.id), run: m.run, loading: !!m.partial };
        else if (v?.kind === 'table') S.table = { ...v, source: m.id, sel: new Set(), run: m.run, loading: !!m.partial };
        else if (v?.kind === 'pages') S.pages = { ...pages.open(v, m.id, S.pages), run: m.run, loading: !!m.partial };
        document.title = m.title;
        render();
        break;
      }
      case 'term:out': term.write(m.text, m.tone); break;
      case 'term:done': term.done(); break;
      case 'term:clear': term.clear(); break;
      case 'term:completions': term.complete(m.line, m.items); break;
      case 'term:commands': S.commands = m.commands; if (S.screen === 'commands') renderKeepFocus(); break;
      case 'scripts': S.scripts = m.scripts; if (S.screen === 'scripts') render(); break;
      case 'history': S.history = m.rows; if (S.screen === 'history') render(); break;
      case 'conformity': S.conformity = { ...S.conformity, [m.repo]: m.rows }; S.openRepo = m.repo; if (S.screen === 'conformity') render(); break;
      case 'conformity:all': S.conformity = m.results || {}; if (S.screen === 'conformity') render(); break;
      case 'vault:value': { const id = m.scope + '|' + m.key + '|' + m.env; if (m.value === undefined) delete S.revealed[id]; else S.revealed[id] = m.value ?? '∅'; render(); break; }
      case 'vault:resolved': S.resolved = m; render(); break;
      case 'vault:importPlan': if (m.ask === S.importAsk) { S.importAsk = null; void importVault(m); } break; // the window that asked, not the others
      case 'remote:repos': S.remote = m; if (S.screen === 'fleet') render(); break;
      case 'remote:gone': if (S.remote) { S.remote = { ...S.remote, groups: S.remote.groups.map(g => ({ ...g, repos: g.repos.filter(r => !m.ids.includes((g.place + '/' + r.name).toLowerCase())) })) }; if (S.screen === 'fleet') render(); } break;
      case 'outputs': S.outputs = m; if (S.screen === 'outputs') render(); break;
      case 'look:catalog': S.look = m.data; if (!S.lookDraft || m.data?.saved || S.lookPack !== m.data?.dir) S.lookDraft = null; S.lookPack = m.data?.dir; if (S.screen === 'style') render(); break;
      case 'plugins:repo': S.pluginsRepo = m.data; if (S.screen === 'plugins') render(); break;
      case 'connectors': S.connectors = m; if (S.screen === 'plugins') render(); break;
      case 'plugins': {
        // a plugin just enabled: a short tour of the places where it adds something
        const before = new Map((S.plugins?.items || []).map(p => [p.id, p.state]));
        S.plugins = m;
        // only a plugin enabled for the first time: one already enabled whose new files were just approved (approve) has no tour
        const fresh = S.pluginsSeen ? m.items.filter(p => p.state === 'enabled' && !['enabled', 'approve'].includes(before.get(p.id)) && p.actions.length) : [];
        S.pluginsSeen = true;
        if (fresh.length) startTour(fresh[0]);
        else if (S.screen === 'plugins') render();
        break;
      }
      case 'starter:git': S.starterGit = m.data; render(); break;
      case 'plugin:terminals': case 'plugin:terminal': if (pages.receive(S.pages, m)) render(); break;
      case 'plugin:done': if (S.pending?.delete(m.id + ':' + m.command)) render(); break;
      case 'plugin:progress': {
        const pend = S.pending?.get(m.id + ':' + m.command); if (pend) { pend.line = m.text; updatePending(); }
        if (S.graph?.source === m.id && S.graph.busy) {
          S.graph.line = m.text;
          const el = document.querySelector('.gv-line');
          if (el) el.textContent = m.text;
        }
        if (S.table && S.table.source === m.id && (S.table.busy || S.table.loading)) { S.table.line = m.text; const el = document.querySelector('.tv-line'); if (el) el.textContent = m.text; }
        break;
      }
      case 'plugin:result': {
        const v = m.value?.view;
        // the view is there: the card of what is running leaves
        if (m.partial && !m.quiet) S.pending?.delete(m.id + ':' + m.command);
        if (follows(m)) break;
        const done = !m.quiet && !m.partial && S.pending?.get(m.id + ':' + m.command);
        if (done) {
          const took = Math.round((Date.now() - done.started) / 1000);
          if (!v && !m.error) toast(done.title + T(': done', ' : terminé') + (took > 2 ? ' (' + took + ' s)' : ''), 'ok');
          S.pending.delete(m.id + ':' + m.command);
        }
        if (m.quiet && S.pages?.source === m.id && S.pages.calls?.has(m.callId)) {
          const now = S.pages; settle(now, m);
          if (!m.error && v?.kind === 'pages') S.pages = { ...pages.open(v, m.id, now), hash: now.hash, loading: !!m.partial };
          render(); break;
        }
        if (m.quiet) {
          const g = S.graph;
          // A graph action may open a review table. Keep the graph for Back and for the confirmed result.
          const fromTable = S.table?.source === m.id && S.table.calls?.has(m.callId);
          const fromGraph = g?.source === m.id && g.calls?.has(m.callId);
          if (!fromTable && !fromGraph) break;
          if (fromTable) {
            settle(S.table, m);
            if (!m.error && v?.kind === 'table') {
              const old = S.table;
              if (!tableKeepsState(old, v)) { const body = document.querySelector('.tv-body'); if (body) body.scrollTop = 0; }
              S.table = nextTable(old, v, m.id);
            }
            if (m.error || v?.kind !== 'graph') { render(); break; }
            // the command goes on: what follows is for the graph that takes the place of the table
            const goesOn = m.partial ? S.table.calls.get(m.callId) : null;
            S.table = null;
            // back to a graph that is not the one behind (the table was opened by itself, or from another repository)
            if (g?.source !== m.id || v.repo !== g.repo) { S.graph = newGraph(v, m.id); if (goesOn) { S.graph.calls = new Map([[m.callId, goesOn]]); S.graph.busy = true; } render(); break; }
            if (goesOn) { (g.calls ||= new Map()).set(m.callId, goesOn); g.busy = true; }
          } else {
            settle(g, m);
            if (!m.error && v?.kind === 'table') S.table = { ...v, source: m.id, sel: new Set() };
            if (m.error || v?.kind !== 'graph' || v.repo !== g.repo) { render(); break; }
          }
          const keep = { calls: g.calls, busy: g.busy, pos: g.pos, zoom: g.zoom, pan: g.pan, fitted: true, undo: m.command === 'graph' || v.saved ? [] : g.undo, pick: v.nodes.some(n => n.id === g.pick) ? g.pick : null, pickGroup: v.groups.some(x => x.id === g.pickGroup) ? g.pickGroup : null, folded: g.folded, hideSkipped: g.hideSkipped, zone: g.zone, q: g.q };
          S.graph = { ...v, ...keep, source: g.source, base: v.pos || {}, pos: { ...(v.pos || {}), ...keep.pos } };
          if (v.saved) toast(T('ci/ci.yml written: generate the pipeline to apply it.', 'ci/ci.yml écrit : générez le pipeline pour l’appliquer.'), 'ok');
          render();
          break;
        }
        S.pluginResult = m;
        if (v?.kind === 'graph') { S.table = null; S.graph = { ...newGraph(v, m.id), run: m.run, loading: !!m.partial }; render(); } else if (v?.kind === 'table') { S.table = { ...v, source: m.id, sel: new Set(), run: m.run, loading: !!m.partial }; render(); } else if (v?.kind === 'pages') { S.pages = { ...pages.open(v, m.id, S.pages), run: m.run, loading: !!m.partial }; render(); } else if (S.screen === 'plugins') render();
        break;
      }
      case 'ai:state': S.ai = m; if (m.view) S.aiView = m.view; S.aiRunning = !!m.running; if (S.screen === 'assistant') renderKeepFocus(); break;
      case 'ai:view': S.aiView = m.view; S.aiRunning = m.running; if (S.screen === 'assistant') { renderKeepFocus(); requestAnimationFrame(() => { const l = document.getElementById('ai-log'); if (l) l.scrollTop = l.scrollHeight; }); } break;
      case 'ai:attached': S.aiFiles = [...(S.aiFiles || []), ...m.files.filter(f => !(S.aiFiles || []).some(x => x.path === f.path))]; if (S.screen === 'assistant') renderKeepFocus(); break;
      case 'run:doctor': post('conform:all'); break;
      default: break;
    }
    if (m.type === 'plugin:result' || m.type === 'solo') follow();
  });
  window.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
    if (e.ctrlKey && e.key === '`') { e.preventDefault(); S.dock = !S.dock; keep(); render(); if (S.dock) focusTerm(); }
  });

  render();
  post('fleet:refresh');
  post('term:help');
  post('script:list');
  post('conform:get');
  post('plugin:list');
  if (window.corralPhone?.local) post('sync:look');
  repo?.start();
  load(screenOf(S.screen));
})();
