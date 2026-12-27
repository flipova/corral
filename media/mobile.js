'use strict';
/*
 * The phone around the screens of Corral: pairing, the link with the computer, the questions VS Code would ask, the
 * files, the bar at the bottom, and what waits for the computer. corral.js and repo.js run unchanged: they find here the
 * `acquireVsCodeApi` they expect, and their messages go to the computer (core/mobile.cjs) or, when it is off, to
 * mobile-host.js.
 */
(() => {
  const fr = document.documentElement.lang === 'fr';
  const T = (en, f) => (fr ? f : en);
  const ic = corralIcons.icon;
  /** This page is served by the Corral of this very phone (standalone/), not by a computer. */
  const LOCAL = 'local' in document.body.dataset;
  const store = { get: k => { try { return JSON.parse(localStorage.getItem('corral.' + k)); } catch { return null; } }, set: (k, v) => { try { v === null ? localStorage.removeItem('corral.' + k) : localStorage.setItem('corral.' + k, JSON.stringify(v)); return true; } catch { return false; } } };
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) { if (v === undefined || v === null || v === false) continue; if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k === 'value') el.value = v; else el.setAttribute(k, v === true ? '' : v); }
    for (const kid of kids.flat(Infinity)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
    return el;
  }
  const btn = (label, onclick, { kind = '', icon, title, disabled } = {}) => h('button', { type: 'button', class: ['btn', kind, !label && 'icon'].filter(Boolean).join(' '), onclick, title: title || undefined, 'aria-label': title || label, disabled }, icon ? ic(icon) : null, label ? h('span', null, label) : null);

  // the theme of the phone, in the variables corral.css reads (a theme chosen in Corral still comes first: data-theme)
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const theme = () => { document.body.classList.toggle('vscode-dark', dark.matches); document.body.classList.toggle('vscode-light', !dark.matches); };
  theme(); dark.addEventListener('change', theme);

  // only this page speaks to the screens: a message with a source comes from another window, it stops here
  addEventListener('message', e => { if (e.source) e.stopImmediatePropagation(); }, true);
  const show = m => dispatchEvent(new MessageEvent('message', { data: m }));

  // ---- kept on the phone, encrypted with a key that cannot leave this browser -----------------------------------------
  const vault = (() => {
    const run = (mode, fn) => new Promise((ok, no) => {
      const open = indexedDB.open('corral', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('kept');
      open.onerror = () => no(open.error);
      open.onsuccess = () => { const db = open.result; const q = fn(db.transaction('kept', mode).objectStore('kept')); q.onsuccess = () => { ok(q.result); db.close(); }; q.onerror = () => { no(q.error); db.close(); }; };
    });
    let key = null;
    const secret = () => (key ||= (async () => {
      if (!window.crypto?.subtle) throw Error('subtle');
      const had = await run('readonly', s => s.get('key'));
      if (had) return had;
      const made = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await run('readwrite', s => s.put(made, 'key'));
      return made;
    })());
    return {
      async get(name) { try { const x = await run('readonly', s => s.get(name)); return x ? JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: x.iv }, await secret(), x.data))) : null; } catch { return null; } },
      async set(name, value) { try { const iv = crypto.getRandomValues(new Uint8Array(12)); const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await secret(), new TextEncoder().encode(JSON.stringify(value))); await run('readwrite', s => s.put({ iv, data }, name)); return true; } catch { return false; } },
      async drop(name) { try { await run('readwrite', s => s.delete(name)); } catch { /* nothing kept */ } },
    };
  })();

  // ---- the last state known --------------------------------------------------------------------------------------------
  const NOT_KEPT = /^(vault:|ai:|mobile:|term:(out|done|clear|completions)|toast$|busy$|idle$|error$|results$|navigate$|plugin:(result|progress|done)|repo:|solo$|doc:source|doc:fields|preview|watch:row|run:)/;
  let memory = {}, pack = null, saveTimer;
  const cache = {
    get: k => memory[k] || null,
    keep(m) {
      if (NOT_KEPT.test(m.type)) return;
      const key = m.type === 'state' ? (m.selected ? 'state|' + m.selected : 'state') : m.dir ? m.type + '|' + m.dir : m.type;
      memory[key] = m;
      if (m.type === 'state') memory.state = m;
      clearTimeout(saveTimer); saveTimer = setTimeout(() => vault.set('cache', memory), 1500);
    },
  };

  // ---- dialogs ---------------------------------------------------------------------------------------------------------
  /** A window over the screen; `build(done)` gives its parts. Resolves with what `done` is given, null when closed. */
  function dialog(title, build, { cls = '' } = {}) {
    return new Promise(resolve => {
      let overlay;
      const done = v => { overlay.remove(); removeEventListener('keydown', onKey, true); resolve(v); };
      const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
      const { body, foot, focus } = build(done);
      overlay = h('div', { class: 'overlay phone-overlay', onpointerdown: e => { if (e.target === overlay && !overlay.querySelector('input:not([type=search]), textarea')) done(null); } },
        h('div', { class: 'floating dialog form ' + cls, role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, title ? h('div', { class: 'panel-h' }, h('h3', null, title), h('span', { class: 'grow' }), btn('', () => done(null), { icon: 'x', kind: 'quiet', title: T('Close', 'Fermer') })) : null, body, foot ? h('div', { class: 'panel-f' }, h('span', { class: 'grow' }), ...foot) : null));
      overlay.close = done;
      document.body.append(overlay);
      addEventListener('keydown', onKey, true);
      setTimeout(() => focus?.focus(), 30);
    });
  }
  const cancel = done => btn(T('Cancel', 'Annuler'), () => done(null));
  const questions = {
    message: q => dialog('', done => ({
      body: h('div', { class: 'panel-b stack sm' }, h('strong', { class: 'ask-text' }, q.text), q.detail ? h('div', { class: 'ask-detail muted' }, q.detail) : null),
      foot: [cancel(done), ...q.buttons.map((b, i) => btn(b, () => done(i), { kind: i === 0 ? (q.tone === 'warn' && /suppr|delet|écras|overwrit|remov|retir/i.test(b) ? 'danger' : 'primary') : '' }))],
    })),
    input: (q, check) => dialog(q.title || q.prompt || T('Value', 'Valeur'), done => {
      const field = h(q.many ? 'textarea' : 'input', { class: 'input', type: q.many ? undefined : q.password ? 'password' : 'text', rows: q.many ? 5 : undefined, placeholder: q.placeholder || '', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', value: q.value || '' });
      const error = h('p', { class: 'small ask-error', role: 'alert' });
      let turn = 0;
      const valid = async () => { const n = ++turn; const e = check ? await check(field.value) : ''; if (n === turn) error.textContent = e; return !e; };
      const ok = async () => { if (await valid()) done(field.value); };
      let timer; field.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(valid, 250); });
      field.addEventListener('keydown', e => { if (e.key === 'Enter' && !q.many) { e.preventDefault(); void ok(); } });
      return { body: h('div', { class: 'panel-b stack sm' }, q.title && q.prompt ? h('p', { class: 'muted' }, q.prompt) : null, field, error), foot: [cancel(done), btn('OK', ok, { kind: 'primary' })], focus: field };
    }),
    pick: q => dialog(q.title || q.placeholder || T('Choose', 'Choisir'), done => {
      const on = new Set(q.items.flatMap((x, i) => (x.picked ? [i] : [])));
      const list = h('div', { class: 'ask-list' });
      const draw = v => list.replaceChildren(...q.items.map((x, i) => {
        if (x.separator) return v ? null : h('div', { class: 'ask-sep faint small' }, x.label);
        if (v && !(x.label + ' ' + x.description + ' ' + x.detail).toLowerCase().includes(v)) return null;
        const box = q.many ? h('input', { type: 'checkbox', tabindex: -1 }) : null; if (box) box.checked = on.has(i);
        return h('button', { type: 'button', class: 'ask-item', onclick: () => { if (!q.many) return done([i]); on.has(i) ? on.delete(i) : on.add(i); box.checked = on.has(i); } }, box, h('span', { class: 'ask-main' }, h('span', null, x.label), x.description ? h('small', { class: 'muted' }, x.description) : null, x.detail ? h('small', { class: 'faint' }, x.detail) : null));
      }).filter(Boolean));
      draw('');
      return { body: h('div', { class: 'panel-b stack sm' }, q.title && q.placeholder ? h('p', { class: 'muted' }, q.placeholder) : null, q.items.length > 8 ? h('input', { class: 'input', placeholder: T('Search', 'Rechercher'), autocapitalize: 'off', oninput: e => draw(e.target.value.toLowerCase()) }) : null, list), foot: q.many ? [cancel(done), btn('OK', () => done([...on].sort((a, b) => a - b)), { kind: 'primary' })] : null };
    }),
    browse: q => dialog(q.title || T('On the computer', 'Sur l’ordinateur'), done => {
      const where = h('code', { class: 'ask-path' }), list = h('div', { class: 'ask-list' }), chosen = new Set();
      let at = '';
      const wanted = f => !q.extensions?.length || q.extensions.includes('*') || q.extensions.includes(f.split('.').pop());
      const go = async path => {
        list.replaceChildren(h('span', { class: 'spin' }));
        const d = await dirOf(path); at = d.path; where.textContent = d.path; chosen.clear();
        list.replaceChildren(...[d.error ? h('p', { class: 'muted' }, d.error) : null, d.up ? h('button', { type: 'button', class: 'ask-item', onclick: () => go(d.up) }, ic('up'), h('span', { class: 'ask-main' }, '..')) : null,
          ...d.entries.filter(e => e.dir || (q.files && wanted(e.name))).map(e => h('button', { type: 'button', class: 'ask-item', onclick: ev => { if (e.dir) return void go(e.path); if (!q.many) return done([e.path]); const b = ev.currentTarget; chosen.has(e.path) ? chosen.delete(e.path) : chosen.add(e.path); b.classList.toggle('on'); } }, ic(e.dir ? 'folder' : 'docs'), h('span', { class: 'ask-main' }, e.name)))].filter(Boolean));
      };
      void go(q.from);
      return { body: h('div', { class: 'panel-b stack sm' }, where, list), foot: [cancel(done), q.folders ? btn(T('This folder', 'Ce dossier'), () => done([at]), { kind: 'primary' }) : null, q.files && q.many ? btn('OK', () => done([...chosen]), { kind: 'primary' }) : null].filter(Boolean) };
    }),
  };
  const ask = (kind, q, check) => questions[kind]({ buttons: [], items: [], ...q, items: (q.items || []).map(x => ({ description: '', detail: '', ...x })) }, check);
  const toast = (text, tone = '') => show({ type: 'toast', text, tone });
  function openUrl(url, label) {
    if (!/^https?:\/\//.test(url)) return;
    // opened from a tap it works at once; after a wait the browser refuses, and the button does it
    if (navigator.userActivation?.isActive && open(url, '_blank', 'noopener')) return;
    void dialog(label || T('Open the page', 'Ouvrir la page'), done => ({ body: h('div', { class: 'panel-b' }, h('code', { class: 'ask-path' }, url)), foot: [cancel(done), btn(T('Open', 'Ouvrir'), () => { open(url, '_blank', 'noopener'); done(1); }, { icon: 'external', kind: 'primary' })] }));
  }
  function showFile(m) {
    const area = h('textarea', { class: 'input mono phone-file', spellcheck: 'false', autocapitalize: 'off', readonly: !m.editable, value: m.text });
    void dialog(m.name, done => ({ body: h('div', { class: 'panel-b stack sm' }, m.path ? h('code', { class: 'ask-path' }, m.path) : null, area), foot: [btn(T('Copy', 'Copier'), () => copy(area.value), { icon: 'copy' }), m.editable ? btn(T('Save', 'Enregistrer'), () => { const v = area.value; if (v !== m.text) link.send({ type: 'mobile:save', id: m.id, text: v }); done(1); }, { kind: 'primary' }) : null].filter(Boolean) }), { cls: 'wide full' });
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast(T('Copied', 'Copié'), 'ok'); } catch {
      const area = h('textarea', { class: 'input mono', rows: 4, readonly: true, value: text });
      void dialog(T('Copy', 'Copier'), done => ({ body: h('div', { class: 'panel-b' }, area), foot: [btn(T('Copy', 'Copier'), async () => { try { await navigator.clipboard.writeText(text); done(1); } catch { area.select(); document.execCommand('copy'); done(1); } }, { kind: 'primary' })] }));
    }
  }

  // ---- the link with the computer --------------------------------------------------------------------------------------
  let me = store.get('phone');
  const client = crypto.getRandomValues(new Uint32Array(4)).join('-');
  const dirs = new Map(), checks = new Map(), progress = new Map(), settled = new Map();
  let seq = 0;
  async function api(path, { body, timeout = 8000, signal } = {}) {
    const stop = new AbortController(); const timer = setTimeout(() => stop.abort(), timeout); signal?.addEventListener('abort', () => stop.abort());
    try {
      const r = await fetch('/api/' + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: stop.signal, cache: 'no-store', headers: { ...(me ? { Authorization: 'Bearer ' + me.token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) } });
      const data = await r.json().catch(() => null);
      if (!data) throw Object.assign(Error('HTTP ' + r.status), { status: 502 }); // a tunnel answers in place of the computer
      if (!r.ok) throw Object.assign(Error(data.error || 'HTTP ' + r.status), { status: r.status });
      return data;
    } finally { clearTimeout(timer); }
  }
  /** A folder; or, with `m`, an operation on a file, answered the same way. */
  const dirOf = (path, all, m) => new Promise(resolve => { const id = String(++seq); dirs.set(id, resolve); link.send(m ? { ...m, id } : { type: 'mobile:dir', id, path, all }); setTimeout(() => { if (dirs.delete(id)) resolve({ path, up: '', entries: [], error: T('No answer.', 'Pas de réponse.') }); }, 10000); });
  const link = {
    state: 'wait', session: null, after: 0, out: [], sending: false, computer: me?.computer || '',
    set(state) { if (link.state === state) return; link.state = state; draw(); show({ type: 'mobile:link', state }); },
    /** Sends to the computer; resolves when it is done there. */
    send(m) { const id = client + ':' + ++seq; link.out.push({ id, m }); void link.flush(); return new Promise(ok => settled.set(id, ok)); },
    async flush() {
      if (link.sending || link.state !== 'on' || !link.out.length) return;
      link.sending = true;
      const batch = link.out.slice(0, 100);
      try { await api('send?session=' + link.session, { body: { messages: batch }, timeout: 20000 }); link.out.splice(0, batch.length); } catch (e) { if (e.status === 410 || e.status === 401) { link.sending = false; return; } await new Promise(r => setTimeout(r, 1000)); }
      link.sending = false;
      if (link.out.length) void link.flush();
    },
  };
  let wake = null;
  const nap = ms => new Promise(r => { const timer = setTimeout(r, ms); wake = () => { clearTimeout(timer); r(); }; });
  const hurry = () => { if (document.visibilityState === 'visible') wake?.(); };
  addEventListener('online', hurry); document.addEventListener('visibilitychange', hurry);
  async function connect() {
    for (let tries = 0; ;) {
      try {
        const s = await api('open', { body: { client }, timeout: 6000 });
        const fresh = link.session !== s.session;
        if (fresh) { link.session = s.session; link.after = 0; }
        const back = link.state === 'off';
        me = { ...me, name: s.name, offline: s.offline, computer: s.computer }; store.set('phone', me); link.computer = s.computer;
        tries = 0;
        link.set('on');
        if (fresh && back) resume();
        void link.flush();
        void refreshPack(s);
        for (;;) {
          const { messages } = await api('poll?session=' + link.session + '&after=' + link.after, { timeout: 40000 });
          for (const { n, m } of messages) { link.after = n; try { receive(m); } catch (e) { console.error(e); } }
          if (document.visibilityState !== 'visible' && !messages.length) await nap(2000);
        }
      } catch (e) {
        if (e.status === 401) { await forget(e.message); return; }
        if (e.status === 410) { link.session = null; continue; }
        // one failure is a phone that changes network; two, a computer that is off
        if (tries++ > 0 || link.state !== 'on') { link.set('off'); give(); }
        await nap(Math.min(30000, 1500 * tries));
      }
    }
  }
  /** What had not left yet is answered by the phone. */
  function give() { for (const { m } of link.out.splice(0)) if (!/^mobile:/.test(m.type)) void alone(m); for (const ok of settled.values()) ok(false); settled.clear(); }
  /** The computer is back, or this page is new to it: it says everything again, on the same repository. */
  function resume() {
    if (host.selected()) void link.send({ type: 'select', id: host.selected(), requestId: 0 });
    else void link.send({ type: 'refresh', requestId: 0 });
    for (const type of ['fleet:refresh', 'term:help', 'script:list', 'conform:get', 'plugin:list']) void link.send({ type });
    show({ type: 'toast', tone: 'ok', text: LOCAL ? T('Corral is back.', 'Corral est de retour.') : T('Computer back.', 'Ordinateur de retour.') });
    if (queue().length) void offerQueue();
  }
  async function refreshPack(s) {
    if (!s.offline) { if (pack) { pack = null; await vault.drop('pack'); } return; }
    try { const p = await api('pack', { timeout: 30000 }); pack = p; await vault.set('pack', p); draw(); } catch { /* the one kept stays */ }
  }
  function receive(m) {
    switch (m.type) {
      case 'mobile:ask': void ask(m.kind, m, value => new Promise(ok => { const n = ++seq; checks.set(n, ok); void link.send({ type: 'mobile:check', id: m.id, seq: n, value }); })).then(value => link.send({ type: 'mobile:answer', id: m.id, value })); return;
      case 'mobile:checked': checks.get(m.seq)?.(m.error); checks.delete(m.seq); return;
      case 'mobile:dir': dirs.get(m.id)?.(m); dirs.delete(m.id); return;
      case 'mobile:settled': settled.get(m.id)?.(true); settled.delete(m.id); return;
      case 'mobile:file': showFile(m); return;
      case 'mobile:explore': tools.explore(m.path); return;
      case 'mobile:term': case 'mobile:terms': tools.receive(m); return;
      case 'mobile:saved': toast(T('Saved', 'Enregistré'), 'ok'); return;
      case 'mobile:link': openUrl(m.url); return;
      case 'mobile:copy': void copy(m.text); return;
      case 'mobile:progress': m.done ? progress.delete(m.title) : progress.set(m.title, m.text); draw(); return;
      default: cache.keep(m); if (m.type === 'state' && m.requestId !== undefined) host.select(m.selected || ''); if (m.type === 'watch') badge(m.rows); if (m.type === 'sync:state') { const n = waiting(m); sync = m.running ? m.step || T('synchronizing…', 'synchronisation…') : n ? n + T(' to choose', ' à choisir') : m.last ? T('synchronized ', 'synchronisé ') + new Date(m.last).toLocaleTimeString(document.documentElement.lang, { hour: '2-digit', minute: '2-digit' }) : ''; draw(); } show(m);
    }
  }

  // ---- with the computer off --------------------------------------------------------------------------------------------
  const queue = () => store.get('queue') || [];
  const host = window.corralPhoneHost({ T, emit: m => { if (m.type === 'mobile:file') return showFile(m); if (m.type === 'watch') badge(m.rows); show(m); }, ask, tell: toast, cache, pack: () => pack, openUrl });
  const NAMES = { sync: ['Synchronize', 'Synchroniser'], start: ['New branch', 'Nouvelle branche'], save: ['Commit', 'Commiter'], publish: ['Publish', 'Publier'], quickPush: ['Commit and publish', 'Commiter et publier'], review: ['Open the pull request', 'Ouvrir la pull request'], afterMerge: ['After the merge', 'Après la fusion'], 'fleet:fetch': ['Fetch the fleet', 'Fetch de la flotte'], 'fleet:pull': ['Pull the fleet', 'Pull de la flotte'], 'fleet:cloneAll': ['Clone everything', 'Tout cloner'], 'fleet:clone': ['Clone', 'Cloner'], 'conform:all': ['Check the fleet', 'Vérifier la flotte'], 'conform:check': ['Check the conformity', 'Vérifier la conformité'], 'conform:fix': ['Fix the conformity', 'Corriger la conformité'], 'branch:switch': ['Switch to', 'Passer sur'], generateWorkflow: ['Generate the pipeline', 'Générer le pipeline'], 'script:run': ['Run the script', 'Lancer le script'], 'plugin:run': ['Plugin', 'Plugin'], 'term:run': ['Command', 'Commande'] };
  const nameOf = m => { const n = NAMES[m.type]; return (n ? T(...n) : m.type) + (m.type === 'plugin:run' ? ' ' + m.id + ' · ' + m.command : m.line || m.name || m.message ? ' · ' + String(m.line || m.name || m.message).split('\n')[0].slice(0, 80) : ''); };
  async function alone(m) {
    const how = await host.handle(m).catch(e => { toast(e.message, 'bad'); return true; });
    if (how === true) return;
    if (how === 'no') { toast(LOCAL ? T('Corral is stopped on this phone. In Termux: corral', 'Corral est arrêté sur ce téléphone. Dans Termux : corral') : T('This needs the computer.', 'Ceci a besoin de l’ordinateur.')); if (m.type === 'term:run') show({ type: 'term:done' }); return; }
    if (m.type === 'plugin:run') show({ type: 'plugin:done', id: m.id, command: m.command });
    if (m.type === 'term:run') show({ type: 'term:done' });
    const repo = (cache.get('state')?.repositories || []).find(r => r.id === (m.dir || m.repoId || host.selected()))?.name || m.name || '';
    const yes = await ask('message', { text: LOCAL ? T('Corral is stopped on this phone (Termux: corral). Do this when it is back?', 'Corral est arrêté sur ce téléphone (Termux : corral). Le faire à son retour ?') : T('The computer is off. Do this when it is back?', 'L’ordinateur est éteint. Le faire à son retour ?'), detail: nameOf(m) + (repo ? '\n' + repo : ''), buttons: [T('Do it later', 'Mettre en attente')] });
    if (yes !== 0) return;
    const { requestId, ...kept } = m; void requestId;
    store.set('queue', [...queue(), { id: Date.now() + '-' + ++seq, at: Date.now(), m: kept, dir: host.selected(), label: nameOf(m), repo }]);
    draw(); show({ type: 'mobile:queue' });
  }
  async function offerQueue() {
    const list = queue();
    if (!list.length || link.state !== 'on') return;
    const chosen = await ask('pick', { title: T('Waiting for the computer', 'En attente de l’ordinateur'), placeholder: T('Unticked, an operation is forgotten.', 'Décochée, une opération est oubliée.'), many: true, items: list.map(x => ({ label: x.label, description: x.repo, detail: new Date(x.at).toLocaleString(), picked: true })) });
    if (!chosen) return;
    for (const [i, x] of list.entries()) {
      if (chosen.includes(i)) {
        if (link.state !== 'on') return;
        // one after the other, each on its repository: the computer says when one is done
        if (x.dir && await link.send({ type: 'select', id: x.dir, requestId: ++seq + 1e6 }) === false) return;
        if (await link.send({ ...x.m, ...(x.dir && x.m.repoId ? { repoId: x.dir } : {}), requestId: ++seq + 1e6 }) === false) return; // gone again: it stays in the list
      }
      store.set('queue', queue().filter(q => q.id !== x.id)); draw();
    }
    show({ type: 'mobile:queue' });
    void link.send({ type: 'fleet:refresh' });
  }

  // ---- the frame of the phone --------------------------------------------------------------------------------------------
  let screen = store.get('ui')?.screen || 'home', failing = 0, sync = '';
  const waiting = m => m.repos.reduce((n, r) => n + (r.conflicts?.length || 0), 0) + (m.files?.env?.length ? 1 : 0) + (m.files?.vault ? 1 : 0);
  const strip = h('div', { class: 'phone-strip', role: 'status' }), bar = h('nav', { class: 'phone-bar', 'aria-label': 'Corral' });
  const badge = rows => { failing = rows.filter(r => r.state === 'failed').length; draw(); };
  function draw() {
    const n = queue().length, busy = [...progress.entries()].at(-1);
    strip.className = 'phone-strip ' + link.state;
    strip.replaceChildren(h('span', { class: 'phone-dot' }), h('span', { class: 'ellipsis grow' }, busy ? busy[0] + (busy[1] ? ' · ' + busy[1] : '') : link.state === 'on' ? (LOCAL ? T('On this phone', 'Sur ce téléphone') + (sync ? ' · ' + sync : '') : link.computer) : link.state === 'wait' ? T('Connecting…', 'Connexion…') : LOCAL ? T('Corral stopped: open Termux, type corral', 'Corral arrêté : ouvrez Termux, tapez corral') : link.computer + ' · ' + (host.usable() ? T('off, acting on the forge', 'éteint, action directe sur la forge') : T('off', 'éteint'))), ...(n ? [h('button', { type: 'button', class: 'link', onclick: () => (link.state === 'on' ? offerQueue() : show({ type: 'navigate', screen: 'mobile' })) }, n + T(' waiting', ' en attente'))] : []));
    const tab = (id, icon, label, count) => h('button', { type: 'button', class: screen === id ? 'on' : '', 'aria-current': screen === id ? 'page' : undefined, onclick: () => { menu(false); show({ type: 'navigate', screen: id }); } }, h('span', { class: 'phone-ic' }, ic(icon), count ? h('i', null, count) : null), h('span', null, label));
    bar.replaceChildren(tab('home', 'home', T('Home', 'Accueil')), tab('watch', 'eye', T('Watch', 'Surveiller'), failing), tab('fleet', 'fleet', T('Repos', 'Dépôts')), tab('ci', 'ci', 'Pipelines'), h('button', { type: 'button', class: ['home', 'watch', 'fleet', 'ci'].includes(screen) ? '' : 'on', 'aria-expanded': String(document.body.classList.contains('nav-open')), onclick: () => menu() }, h('span', { class: 'phone-ic' }, ic('menu')), h('span', null, T('More', 'Plus'))));
  }
  const menu = (on = !document.body.classList.contains('nav-open')) => { document.body.classList.toggle('nav-open', on); };
  document.addEventListener('click', e => { if (document.body.classList.contains('nav-open') && !e.target.closest('.phone-bar') && (e.target.closest('.rail-item') || !e.target.closest('.rail'))) menu(false); });

  async function forget(why) {
    store.set('phone', null); store.set('queue', null); await vault.drop('pack'); await vault.drop('cache');
    if (why) try { sessionStorage.setItem('corral.why', why); } catch { /* said once, or not */ }
    location.reload();
  }
  window.corralFit({ T, ic, h, btn, dialog })(document.getElementById('shell'));
  const tools = window.corralTools({ T, ic, h, btn, dialog, ask, link, dirOf, isLocal: LOCAL });
  /** What the screens may ask of the phone (the Phone screen of corral.js). */
  window.corralPhone = { local: LOCAL, android: /Android/.test(navigator.userAgent), copy, files: () => tools.explore(), terminals: () => tools.terminals(), get state() { return link.state; }, get computer() { return link.computer; }, get offline() { return host.usable(); }, queue, run: offerQueue, drop: id => { store.set('queue', queue().filter(q => q.id !== id)); draw(); show({ type: 'mobile:queue' }); }, forget: async () => { if (await ask('message', { text: T('Forget this computer?', 'Oublier cet ordinateur ?'), detail: T('What this phone keeps is erased, forge tokens included. Remove the phone on the computer as well.', 'Ce que garde ce téléphone est effacé, jetons de forge compris. Retirez aussi le téléphone sur l’ordinateur.'), buttons: [T('Forget', 'Oublier')] }) === 0) await forget(); }, kept: () => vault.set('probe', 1), installed: () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true };

  function launch() {
    window.acquireVsCodeApi = () => ({
      getState: () => store.get('ui') || undefined,
      setState: s => { store.set('ui', s); if (s?.screen && s.screen !== screen) { screen = s.screen; draw(); } },
      postMessage: m => {
        if (m.type === 'select') host.select(m.id || '');
        if (link.state === 'off') void alone(m); else void link.send(m);
      },
    });
    document.body.prepend(strip); document.body.append(bar);
    draw();
    const scripts = document.getElementById('corral-scripts').content.textContent.trim().split(' ');
    (function next() { const src = scripts.shift(); if (src) document.head.append(h('script', { src, onload: next })); }());
    void connect();
  }

  // ---- pairing -------------------------------------------------------------------------------------------------------------
  function pairing() {
    const agent = navigator.userAgent;
    const name = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' : /Android/.test(agent) ? (/;\s([^;)]+?)(?: Build|\))/.exec(agent)?.[1]?.replace(/^K$/, '') || 'Android') : T('Browser', 'Navigateur');
    const code = h('input', { class: 'input phone-code', placeholder: 'ABCDE-FGHJK', autocomplete: 'one-time-code', autocapitalize: 'characters', spellcheck: 'false', 'aria-label': 'Code', value: decodeURIComponent(location.hash.slice(1)).replace(/^(\w{5})(\w{5})$/, '$1-$2') });
    const label = h('input', { class: 'input', value: name, maxlength: 40, 'aria-label': T('Name of this phone', 'Nom de ce téléphone') });
    const error = h('p', { class: 'small ask-error', role: 'alert' });
    try { error.textContent = sessionStorage.getItem('corral.why') || ''; sessionStorage.removeItem('corral.why'); } catch { /* private window */ }
    const go = btn(T('Pair', 'Relier'), async () => {
      error.textContent = ''; go.disabled = true; go.lastChild.textContent = T('Answer on the computer…', 'Répondez sur l’ordinateur…');
      try {
        me = await api('pair', { body: { code: code.value, name: label.value }, timeout: 5 * 60000 });
        if (!store.set('phone', me)) throw Error(T('This browser keeps nothing (private window?).', 'Ce navigateur ne garde rien (navigation privée ?).'));
        history.replaceState(null, '', '/'); location.reload();
      } catch (e) { me = null; error.textContent = e.name === 'AbortError' ? T('No answer.', 'Pas de réponse.') : e.message; go.disabled = false; go.lastChild.textContent = T('Pair', 'Relier'); }
    }, { kind: 'primary' });
    document.getElementById('shell').replaceChildren(h('main', { class: 'phone-pair' }, ic('mark'), h('h1', null, 'Corral'), h('p', { class: 'muted' }, LOCAL ? T('In Termux, type: corral open', 'Dans Termux, tapez : corral open') : T('On the computer: Corral, screen Phone, Pair a phone.', 'Sur l’ordinateur : Corral, écran Téléphone, Relier un téléphone.')), h('label', { class: 'field' }, h('span', null, 'Code'), code), h('label', { class: 'field' }, h('span', null, T('Name of this phone', 'Nom de ce téléphone')), label), error, go));
  }

  // the page is kept only on an address the browser trusts; without it, everything works but the computer has to be on
  navigator.serviceWorker?.register('/sw.js').catch(() => {});
  if (!me) { pairing(); addEventListener('hashchange', pairing); return; }
  (async () => { memory = (await vault.get('cache')) || {}; pack = await vault.get('pack'); launch(); })();
})();
