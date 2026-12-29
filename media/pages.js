'use strict';
/*
 * The view `pages` of a plugin: a tab per page, and one page open. A page is a Markdown text, laid out as a document, or
 * a terminal of the computer (`live: 'terminals'`): what it writes then comes by itself, without the plugin.
 *
 * A Markdown text comes from a file anybody may have written: its HTML goes through `clean`, which keeps the tags of a
 * text and nothing that runs, loads or leaves the page.
 */
window.corralPages = kit => {
  const { h, ic, T, btn, post, act, close, badge, redraw } = kit;

  // ---- a Markdown text → a page --------------------------------------------------------------------------------------
  const md = window.markdownit ? window.markdownit({ html: true, linkify: true, breaks: false }) : null;
  const TAGS = new Set('A ABBR B BLOCKQUOTE BR CAPTION CENTER CODE DD DEL DETAILS DIV DL DT EM FIGCAPTION FIGURE H1 H2 H3 H4 H5 H6 HR I IMG INS KBD LI MARK OL P PICTURE PRE Q S SAMP SMALL SPAN STRONG SUB SUMMARY SUP TABLE TBODY TD TFOOT TH THEAD TR U UL VAR'.split(' '));
  const GONE = new Set('SCRIPT STYLE IFRAME OBJECT EMBED TEMPLATE NOSCRIPT SVG MATH LINK META BASE FORM TEXTAREA SELECT AUDIO VIDEO CANVAS'.split(' '));
  const KEPT = { A: ['href', 'title', 'name'], IMG: ['src', 'alt', 'title', 'width', 'height', 'align'], TD: ['align', 'colspan', 'rowspan'], TH: ['align', 'colspan', 'rowspan'], OL: ['start'], DETAILS: ['open'], P: ['align'], DIV: ['align'], H1: ['align'], H2: ['align'], H3: ['align'], CODE: ['class'] };
  /** The elements of `from`, rebuilt one by one: only the tags and the attributes above. */
  function clean(from, into) {
    for (const n of from.childNodes) {
      if (n.nodeType === 3) { into.append(document.createTextNode(n.nodeValue)); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.nodeName.toUpperCase();
      if (GONE.has(tag)) continue;
      if (!TAGS.has(tag)) { clean(n, into); continue; }
      const el = document.createElement(tag);
      for (const a of KEPT[tag] || []) if (n.hasAttribute(a)) { const v = n.getAttribute(a); if (a === 'src') el.dataset.src = v; else if (a !== 'class' || /^language-[\w+#.-]+$/.test(v)) el.setAttribute(a, v); }
      clean(n, el); into.append(el);
    }
    return into;
  }
  const slug = text => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
  const NOTES = { NOTE: ['Note', 'Note', ''], TIP: ['Tip', 'Conseil', 'ok'], IMPORTANT: ['Important', 'Important', ''], WARNING: ['Warning', 'Attention', 'warn'], CAUTION: ['Caution', 'Danger', 'bad'] };
  /** `follow(href)`: a link that is not of the web. */
  function documentOf(page, follow) {
    const text = String(page.text || '').replace(/^---\n[\s\S]*?\n---\n/, ''), box = h('article', { class: 'wysiwyg pg-doc' });
    if (!md) { box.append(h('pre', null, text)); return box; }
    clean(new DOMParser().parseFromString(md.render(text), 'text/html').body, box);
    const ids = new Map();
    for (const x of box.querySelectorAll('h1,h2,h3,h4,h5,h6')) { const base = slug(x.textContent), n = ids.get(base) || 0; ids.set(base, n + 1); x.dataset.at = n ? base + '-' + n : base; }
    for (const img of box.querySelectorAll('img')) {
      const src = img.dataset.src || '', data = Object.hasOwn(page.images || {}, src) ? page.images[src] : /^data:image\/(?:png|jpeg|gif|webp|svg\+xml)[;,]/.test(src) ? src : '';
      // an image of the web is not fetched: its words, which its link leads to
      if (data) img.src = data; else if (img.alt) img.replaceWith(h('span', { class: 'pg-alt' }, img.alt)); else img.remove();
    }
    for (const a of box.querySelectorAll('a')) {
      const href = a.getAttribute('href') || '';
      if (!a.textContent.trim() && !a.querySelector('img')) { if (!href) continue; a.remove(); continue; }
      a.removeAttribute('href'); if (!href || /^(?!https?:|mailto:)[a-z][a-z\d+.-]*:/i.test(href)) continue;
      a.setAttribute('role', 'link'); a.tabIndex = 0; if (!a.title) a.title = href;
      const go = e => { e.preventDefault(); if (/^https?:/i.test(href)) post('open:url', { url: href }); else if (!/^mailto:/i.test(href)) follow(href); };
      a.addEventListener('click', go); a.addEventListener('keydown', e => { if (e.key === 'Enter') go(e); });
    }
    for (const li of box.querySelectorAll('li')) {
      const first = li.firstChild?.nodeName === 'P' ? li.firstChild.firstChild : li.firstChild, m = first?.nodeType === 3 && /^\s*\[([ xX])\]\s/.exec(first.nodeValue);
      if (!m) continue;
      first.nodeValue = first.nodeValue.slice(m[0].length); li.classList.add('pg-task');
      li.prepend(h('input', { type: 'checkbox', checked: m[1] !== ' ', disabled: true, 'aria-label': m[1] === ' ' ? T('to do', 'à faire') : T('done', 'fait') }));
    }
    for (const q of box.querySelectorAll('blockquote')) {
      const first = q.querySelector('p')?.firstChild, m = first?.nodeType === 3 && /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/.exec(first.nodeValue);
      if (!m) continue;
      first.nodeValue = first.nodeValue.slice(m[0].length); const [en, fr, tone] = NOTES[m[1]];
      q.classList.add('pg-note'); q.prepend(h('strong', { class: 'state ' + tone }, T(en, fr)));
    }
    for (const t of [...box.querySelectorAll('table')]) { const wrap = h('div', { class: 'pg-wide' }); t.replaceWith(wrap); wrap.append(t); }
    for (const code of [...box.querySelectorAll('pre > code.language-mermaid')]) {
      if (!window.mermaid) break;
      const drawn = h('div', { class: 'pg-draw' }), source = code.textContent, pre = code.parentElement;
      window.mermaid.render('p' + Math.random().toString(36).slice(2), source).then(({ svg }) => { drawn.innerHTML = svg; pre.replaceWith(drawn); }, () => { /* its text stays */ });
    }
    return box;
  }

  // ---- the view --------------------------------------------------------------------------------------------------------
  const pageOf = pv => pv.page || {};
  const keyOf = pv => pv.source + '|' + (pv.viewKey || '') + '|' + pv.open;
  const tabsOf = pv => (pv.live === 'terminals' && pv.items ? pv.items.map(x => ({ id: x.id, label: x.name, title: [x.cwd, x.running].filter(Boolean).join('\n'), tone: x.running ? 'run' : x.exit ? 'bad' : '' })) : pv.tabs || []);
  const watch = pv => { if (pv.live === 'terminals') post('plugin:watch', { id: pv.source, terminal: pv.open || '' }); };
  const leave = pv => { if (pv?.live === 'terminals') post('plugin:watch', { id: pv.source, terminal: null }); };

  /** The view that a plugin sends: what was typed, scrolled and listened to stays, when it is about the same thing. */
  function open(v, source, old) {
    const same = old && old.source === source && old.viewKey === v.viewKey ? old : null;
    const pv = { ...v, source, calls: same?.calls, busy: same?.busy, draft: same?.draft || '', past: same?.past || [], parts: same?.parts || new Map(), items: v.items || same?.items };
    if (!tabsOf(pv).some(x => x.id === pv.open)) pv.open = tabsOf(pv)[0]?.id || '';
    if (!same && old) leave(old);
    if (pv.live === 'terminals') { pv.text = same && same.open === pv.open ? same.text : null; if (!same || same.open !== pv.open) queueMicrotask(() => watch(pv)); }
    return pv;
  }
  function choose(pv, id, hash = '') {
    if (id === pv.open) { jump(pv, hash); return; }
    if (pv.live === 'terminals') { pv.open = id; pv.text = null; watch(pv); redraw(); return; }
    pv.hash = hash;
    act(pv, { ...pv.choose, label: tabsOf(pv).find(x => x.id === id)?.label || id, args: { ...(pv.choose?.args || {}), open: id } });
  }
  function jump(pv, hash) {
    const to = hash && [...document.querySelectorAll('.pg-doc [data-at]')].find(x => x.dataset.at === slug(decodeURIComponent(hash)) || x.dataset.at === decodeURIComponent(hash).toLowerCase());
    if (to) to.scrollIntoView({ block: 'start' });
  }
  /** A link of a page: another page (its tab), a heading, or a file of the same folder, opened by Corral. */
  function follow(pv, href) {
    const [file, hash = ''] = href.split('#'); let name; try { name = decodeURI(file).replace(/^\.\//, ''); } catch { return; }
    if (!name) { jump(pv, hash); return; }
    const tab = tabsOf(pv).find(x => x.id === name);
    if (tab) choose(pv, tab.id, hash); else if (pageOf(pv).folder) post('plugin:file', { id: pv.source, file: pageOf(pv).folder + '/' + name.replace(/^\/+/, '') });
  }

  const bottom = el => el.scrollTop + el.clientHeight >= el.scrollHeight - 30;
  const write = (el, text) => { const stay = bottom(el); el.textContent = text; if (stay) el.scrollTop = el.scrollHeight; };
  /** What Corral says of the terminals: their list, or what the one that is open wrote. True when the view is to be drawn again. */
  function receive(pv, m) {
    if (!pv || pv.live !== 'terminals' || pv.source !== m.id) return false;
    if (m.type === 'plugin:terminals') {
      const before = pv.open; pv.items = m.items;
      if (!m.items.some(x => x.id === pv.open)) { pv.open = (m.items.find(x => x.active) || m.items.at(-1))?.id || ''; pv.text = null; if (pv.open && pv.open !== before) watch(pv); }
      return true;
    }
    if (m.terminal !== pv.open) return false;
    const empty = !pv.text; pv.text = m.text !== undefined ? m.text : (pv.text || '') + m.add;
    const el = document.querySelector('.pg-term');
    if (!el || empty) return true;
    if (m.text !== undefined) write(el, m.text); else { const stay = bottom(el); el.append(m.add); if (stay) el.scrollTop = el.scrollHeight; }
    return false;
  }

  function terminal(pv) {
    const item = pv.items?.find(x => x.id === pv.open), send = (command, args) => act(pv, { command, label: command, args: { terminal: pv.open, ...args }, quiet: true });
    const line = h('input', { class: 'input mono pg-line', id: 'pg-line', value: pv.draft, placeholder: item?.running ? T('Answer the program, then Enter', 'Répondez au programme, puis Entrée') : T('A command, then Enter', 'Une commande, puis Entrée'), 'aria-label': T('Type in this terminal', 'Taper dans ce terminal'),
      autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'send',
      oninput: e => { pv.draft = e.target.value; pv.at = undefined; },
      onkeydown: e => {
        if (e.isComposing) return;
        if (e.key === 'Enter') { e.preventDefault(); submit(); }
        // the commands typed here, as in a shell
        if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && pv.past.length) { e.preventDefault(); back(e.key === 'ArrowUp' ? -1 : 1); }
      } });
    const back = step => { pv.at = Math.max(0, Math.min(pv.past.length, (pv.at ?? pv.past.length) + step)); pv.draft = line.value = pv.past[pv.at] || ''; };
    const submit = () => { const text = line.value; if (!pv.open) return; if (text.trim() && !item?.running) pv.past = [...pv.past.filter(x => x !== text), text].slice(-50); pv.at = undefined; pv.draft = line.value = ''; send(pv.input.command, { text }); };
    const key = (label, id, title) => h('button', { type: 'button', class: 'pg-key', title, onmousedown: e => e.preventDefault(), onclick: () => send(pv.keys.command, { key: id }) }, label);
    const out = h('pre', { class: 'pg-term', tabindex: '0', 'aria-label': item?.name || '' }, pv.text || '');
    const empty = pv.text ? null : h('p', { class: 'pg-empty muted' }, !pv.open ? pv.empty || '' : item?.follows ? T('Nothing written yet. What you run from now on shows here.', 'Rien d’écrit pour l’instant. Ce que vous lancez maintenant s’affiche ici.') : T('VS Code says nothing of what was written before, nor of a shell it does not integrate with: Screen copies what the terminal shows.', 'VS Code ne dit rien de ce qui a été écrit avant, ni d’un shell sans intégration : Écran copie ce que montre le terminal.'));
    return h('div', { class: 'pg-body pg-live' }, empty, out,
      !pv.open ? null : h('div', { class: 'pg-type' },
        h('div', { class: 'pg-keys' }, key('Ctrl+C', 'ctrl-c', T('Interrupt', 'Interrompre')), ...(item?.running ? [key('↑', 'up', T('Up', 'Haut')), key('↓', 'down', T('Down', 'Bas')), key('⏎', 'enter', T('Enter', 'Entrée')), key('Tab', 'tab', 'Tab'), key(T('Esc', 'Échap'), 'escape', T('Escape', 'Échap'))] : [])),
        h('form', { class: 'row', onsubmit: e => { e.preventDefault(); submit(); } }, line, btn(T('Send', 'Envoyer'), submit, { kind: 'primary', small: true }))));
  }
  function reading(pv) {
    const p = pageOf(pv);
    if (p.text === undefined) return h('div', { class: 'pg-body' }, h('p', { class: 'pg-empty muted' }, pv.empty || ''));
    // the same text keeps its element: its diagrams are drawn once
    let part = pv.parts.get(pv.open);
    if (!part || part.text !== p.text || part.modified !== p.modified) { part = { text: p.text, modified: p.modified, el: documentOf(p, href => follow(current, href)) }; pv.parts.set(pv.open, part); }
    const heads = [...part.el.querySelectorAll('h2,h3')];
    return h('div', { class: 'pg-body' + (heads.length > 2 ? ' pg-with' : '') }, part.el,
      heads.length > 2 ? h('nav', { class: 'pg-side', 'aria-label': T('On this page', 'Sur cette page') }, h('strong', { class: 'small faint' }, T('On this page', 'Sur cette page')), ...heads.map(x => h('button', { type: 'button', class: 'link ' + x.nodeName.toLowerCase(), onclick: () => x.scrollIntoView({ block: 'start' }) }, x.textContent))) : null);
  }

  let last = '', current = null;
  function view(pv) {
    current = pv;
    // where one was: the element is made again, its place is put back
    const was = document.querySelector(pv.live ? '.pg-term' : '.pg-body'), key = keyOf(pv), same = last === key; last = key;
    const top = was?.scrollTop || 0, end = !was || bottom(was), typing = document.activeElement?.id === 'pg-line' ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null, side = document.querySelector('.pg-tabs')?.scrollLeft || 0;
    const tabs = tabsOf(pv), choice = pv.choice;
    const strip = h('div', { class: 'tabs pg-tabs', role: 'tablist' }, ...tabs.map(x => h('button', { type: 'button', role: 'tab', class: x.id === pv.open ? 'on' : '', 'aria-selected': String(x.id === pv.open), title: x.title || x.label, onclick: () => choose(pv, x.id) }, x.tone ? h('i', { class: 'tv-dot ' + x.tone }) : null, h('span', null, x.label))));
    const el = h('div', { class: 'gv pg' },
      h('div', { class: 'gv-head' }, ic(pv.icon || 'docs'), h('strong', null, pv.title), badge(pv.source),
        pv.busy || pv.loading ? h('span', { class: 'spin', role: 'status', 'aria-label': T('working…', 'en cours…') }) : null,
        ...(pv.notes || []).slice(0, 2).map(x => h('span', { class: 'faint small ellipsis' }, x)), h('span', { class: 'grow' }),
        choice?.options?.length > 1 ? h('select', { class: 'input tv-filter tv-choice', 'aria-label': choice.label, title: choice.label, onchange: e => act(pv, { command: choice.command, label: choice.label, args: { [choice.id]: e.target.value } }) }, ...choice.options.map(o => h('option', { value: String(o.value), selected: String(o.value) === String(choice.value) }, o.label || o.value))) : null,
        ...(pv.actions || []).filter(a => !a.page || pv.open).map(a => btn(a.label, () => (a.file ? post('plugin:file', { id: pv.source, file: a.file }) : act(pv, { ...a, args: { ...(a.args || {}), ...(a.page ? { [a.page]: pv.open } : {}) } })), { small: true, icon: a.icon, title: a.title, kind: a.kind || '' })),
        btn('', () => { leave(pv); close(); }, { icon: 'x', kind: 'quiet', small: true, title: T('Close', 'Fermer') })),
      tabs.length ? strip : null,
      pv.live === 'terminals' ? terminal(pv) : reading(pv));
    queueMicrotask(() => {
      const box = document.querySelector(pv.live ? '.pg-term' : '.pg-body'); if (box) box.scrollTop = pv.live && (end || !same) ? box.scrollHeight : same ? top : 0;
      const s = document.querySelector('.pg-tabs'); if (s) { s.scrollLeft = side; if (!same) s.querySelector('.on')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }
      if (typing) { const line = document.getElementById('pg-line'); if (line) { line.focus({ preventScroll: true }); line.setSelectionRange(...typing); } }
      if (pv.hash) { const at = pv.hash; pv.hash = ''; jump(pv, at); }
    });
    return el;
  }
  return { open, view, receive, leave, watch, clean, documentOf, slug };
};
