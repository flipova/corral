'use strict';
/*
 * The document editor: what you see is what is exported. Each block of a Corral document is edited as formatted text
 * (headings, bold, lists, quotes, code, links, tables, images), the zones to fill are chips (click to fill), the
 * automatic zones and the comments of the templates are kept as they are, the schemas are edited as Mermaid with a
 * live preview. Only the blocks you touched are written back, as Markdown, so the rest of the file stays byte for byte.
 */
window.corralEditor = kit => {
  const { h, ic, T, btn, ask, toast } = kit;
  const md = window.markdownit ? window.markdownit({ html: false, linkify: false, breaks: false }) : null;
  const OPEN = '\uE000', CLOSE = '\uE001';
  if (window.mermaid) try { window.mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: document.body.classList.contains('vscode-dark') ? 'dark' : 'neutral' }); } catch { /* the preview stays empty */ }

  // ---- Markdown → editable HTML ------------------------------------------------------------------------------------
  /** Hides what must survive untouched (zones, automatic zones, comments) behind tokens, renders, then shows chips. */
  function toHtml(body, images) {
    const kept = [];
    const keep = (raw, kind, label, extra = {}) => { kept.push({ raw, kind, label, ...extra }); return OPEN + (kept.length - 1) + CLOSE; };
    let text = String(body || '')
      .replace(/<!--auto:([\w.-]+)-->([\s\S]*?)<!--\/auto-->/g, (raw, key, value) => keep(raw, 'auto', value.trim() || key, { key }))
      .replace(/<!--[\s\S]*?-->/g, raw => keep(raw, 'note', raw.slice(4, -3).trim()))
      .replace(/\[\?([^\]\n]+)\]/g, (raw, label) => keep(raw, 'zone', label))
      .replace(/\[=([^\]\n]+)\]/g, (raw, key) => keep(raw, 'auto', key, { key }));
    let html = md ? md.render(text) : '<p>' + text.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</p>';
    html = html.replace(new RegExp(OPEN + '(\\d+)' + CLOSE, 'g'), (_, i) => {
      const k = kept[+i];
      const raw = k.raw.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
      const label = String(k.label).replace(/&/g, '&amp;').replace(/</g, '&lt;');
      if (k.kind === 'note') return '<span class="chip note" contenteditable="false" data-raw="' + raw + '" title="' + label.replace(/"/g, '&quot;') + '">·</span>';
      return '<span class="chip ' + k.kind + '" contenteditable="false" data-raw="' + raw + '">' + label + '</span>';
    });
    const box = document.createElement('div');
    box.innerHTML = html;
    for (const img of box.querySelectorAll('img')) { const src = img.getAttribute('src'); img.dataset.src = src; if (images?.[src]) img.src = images[src]; }
    return box;
  }

  // ---- editable HTML → Markdown ------------------------------------------------------------------------------------
  const escapeText = s => s.replace(/\\/g, '\\\\').replace(/\*/g, '\\*').replace(/(^|[^\w])_|_(?=[^\w]|$)/g, (m) => m.replace('_', '\\_')).replace(/`/g, '\\`');
  const escapeLine = s => s.replace(/^(\s*)(#{1,6}\s|>|[-+]\s|\d+[.)]\s)/, '$1\\$2');
  function rawText(node) {
    let out = '';
    for (const n of node.childNodes) out += n.nodeType === 3 ? n.nodeValue : n.classList?.contains('chip') ? n.dataset.raw : n.nodeName === 'BR' ? '\n' : rawText(n);
    return out;
  }
  function inline(node) {
    let out = '';
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { out += escapeText(n.nodeValue.replace(/\u00a0/g, ' ')); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.nodeName;
      if (n.classList.contains('chip')) out += n.dataset.raw;
      else if (tag === 'BR') out += '\\\n';
      else if (tag === 'STRONG' || tag === 'B') { const x = inline(n); out += x.trim() ? '**' + x + '**' : x; }
      else if (tag === 'EM' || tag === 'I') { const x = inline(n); out += x.trim() ? '*' + x + '*' : x; }
      else if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE') out += '~~' + inline(n) + '~~';
      else if (tag === 'CODE') { const x = rawText(n); out += x.includes('`') ? '`` ' + x + ' ``' : '`' + x + '`'; }
      else if (tag === 'A') out += '[' + inline(n) + '](' + (n.getAttribute('href') || '') + ')';
      else if (tag === 'IMG') out += '![' + (n.getAttribute('alt') || '') + '](' + (n.dataset.src || n.getAttribute('src') || '') + ')';
      else out += inline(n);
    }
    return out;
  }
  function list(node, depth) {
    const ordered = node.nodeName === 'OL';
    let n = Number(node.getAttribute('start') || 1);
    const items = [];
    let loose = false;
    for (const li of node.children) {
      if (li.nodeName !== 'LI') continue;
      const marker = ordered ? (n++) + '. ' : '- ';
      const pad = '  '.repeat(depth);
      const head = document.createElement('span'); const nested = []; const paras = [];
      for (const c of [...li.childNodes]) {
        if (c.nodeType === 1 && (c.nodeName === 'UL' || c.nodeName === 'OL')) nested.push(list(c, depth + 1));
        else if (c.nodeType === 1 && c.nodeName === 'P') { loose = true; paras.push(inline(c).trim()); }
        else head.append(c.cloneNode(true));
      }
      const first = [inline(head).trim(), ...paras].filter(Boolean);
      items.push([pad + marker + (first.shift() || ''), ...first.map(x => pad + '  ' + x), ...nested].join('\n'));
    }
    return items.join(loose ? '\n\n' : '\n');
  }
  function table(node) {
    const rows = [...node.querySelectorAll('tr')].map(tr => [...tr.children].map(td => inline(td).replace(/\|/g, '\\|').replace(/\n/g, ' ').trim()));
    if (!rows.length) return '';
    const width = Math.max(...rows.map(r => r.length));
    const pad = r => [...r, ...Array(width - r.length).fill('')];
    return ['| ' + pad(rows[0]).join(' | ') + ' |', '|' + Array(width).fill('---').join('|') + '|', ...rows.slice(1).map(r => '| ' + pad(r).join(' | ') + ' |')].join('\n');
  }
  function blocks(node) {
    const out = [];
    let loose = document.createElement('p');
    const flush = () => { if (loose.childNodes.length) { const x = inline(loose).trim(); if (x) out.push(x.split('\n').map(escapeLine).join('\n')); } loose = document.createElement('p'); };
    for (const n of node.childNodes) {
      if (n.nodeType === 3 || (n.nodeType === 1 && /^(STRONG|B|EM|I|CODE|A|SPAN|BR|IMG|S|DEL)$/.test(n.nodeName) && !n.classList.contains('block'))) { loose.append(n.cloneNode(true)); continue; }
      if (n.nodeType !== 1) continue;
      flush();
      const tag = n.nodeName;
      if (/^H[1-6]$/.test(tag)) out.push('#'.repeat(+tag[1]) + ' ' + inline(n).trim());
      else if (tag === 'P' || tag === 'DIV') { const x = n.querySelector('p,h1,h2,h3,h4,ul,ol,table,pre,blockquote') ? blocks(n) : inline(n).trim().split('\n').map(escapeLine).join('\n'); if (x) out.push(x); }
      else if (tag === 'UL' || tag === 'OL') out.push(list(n, 0));
      else if (tag === 'BLOCKQUOTE') out.push(blocks(n).split('\n').map(l => '> ' + l).join('\n').replace(/> $/gm, '>'));
      else if (tag === 'PRE') { const code = n.querySelector('code'); const lang = /language-([\w-]+)/.exec(code?.className || '')?.[1] || ''; out.push('```' + lang + '\n' + rawText(code || n).replace(/\n$/, '') + '\n```'); }
      else if (tag === 'TABLE') out.push(table(n));
      else if (tag === 'HR') out.push('---');
      else if (tag === 'FIGURE') out.push(blocks(n));
      else { const x = inline(n).trim(); if (x) out.push(x); }
    }
    flush();
    return out.filter(Boolean).join('\n\n');
  }
  const toMarkdown = el => blocks(el).replace(/\n{3,}/g, '\n\n').trim();

  // ---- the toolbar -------------------------------------------------------------------------------------------------
  let lastRange = null;
  let lastEditable = null;
  document.addEventListener('selectionchange', () => {
    const s = window.getSelection();
    if (!s.rangeCount) return;
    const r = s.getRangeAt(0);
    const at = (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement)?.closest?.('.wysiwyg');
    if (at) { lastRange = r.cloneRange(); lastEditable = at; }
  });
  function restore() {
    if (!lastRange || !lastEditable?.isConnected) return null;
    lastEditable.focus({ preventScroll: true });
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(lastRange);
    return lastEditable;
  }
  const exec = (cmd, value) => { const el = restore(); if (!el) return toast(T('Click in a section first.', 'Cliquez d’abord dans une section.'), 'info'); document.execCommand(cmd, false, value); el.dispatchEvent(new Event('input', { bubbles: true })); };
  const insertHtml = html => exec('insertHTML', html);
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

  function toolbar(ctx) {
    const tool = (icon, title, fn, label, iconName) => h('button', { class: 'tool', type: 'button', title, 'aria-label': title, onmousedown: e => e.preventDefault(), onclick: fn }, iconName ? ic(iconName) : label ? h('span', { class: 'tool-t' }, label) : ic(icon));
    const style = h('select', { class: 'input tool-select', title: T('Paragraph style', 'Style de paragraphe'), onmousedown: () => { /* keeps the range: restored on change */ }, onchange: e => { exec('formatBlock', e.target.value); e.target.value = ''; } },
      h('option', { value: '' }, T('Style…', 'Style…')), h('option', { value: 'p' }, T('Text', 'Texte')), h('option', { value: 'h1' }, T('Heading 1', 'Titre 1')), h('option', { value: 'h2' }, T('Heading 2', 'Titre 2')), h('option', { value: 'h3' }, T('Heading 3', 'Titre 3')), h('option', { value: 'blockquote' }, T('Quote', 'Citation')), h('option', { value: 'pre' }, T('Code block', 'Bloc de code')));
    return h('div', { class: 'ed-toolbar', role: 'toolbar' },
      style,
      h('span', { class: 'tool-sep' }),
      tool('', T('Bold', 'Gras'), () => exec('bold'), 'B'),
      tool('', T('Italic', 'Italique'), () => exec('italic'), 'I'),
      tool('', T('Strikethrough', 'Barré'), () => exec('strikeThrough'), 'S'),
      tool('', T('Inline code', 'Code'), () => { const s = window.getSelection(); insertHtml('<code>' + esc(s.toString() || 'code') + '</code>'); }, '</>'),
      tool('', T('Link', 'Lien'), async () => { const range = lastRange; const r = await ask({ title: T('Link', 'Lien'), fields: [{ id: 'url', label: 'URL', placeholder: 'https://', required: true }] }); if (r) { lastRange = range; exec('createLink', r.url); } }, null, 'link'),
      h('span', { class: 'tool-sep' }),
      tool('', T('Bulleted list', 'Liste à puces'), () => exec('insertUnorderedList'), '•'),
      tool('', T('Numbered list', 'Liste numérotée'), () => exec('insertOrderedList'), '1.'),
      tool('', T('Table', 'Tableau'), async () => { const range = lastRange; const r = await ask({ title: T('Table', 'Tableau'), fields: [{ id: 'cols', label: T('Columns', 'Colonnes'), value: '3' }, { id: 'rows', label: T('Rows (besides the header)', 'Lignes (hors en-tête)'), value: '2' }] }); if (!r) return; lastRange = range; const c = Math.min(8, Math.max(1, +r.cols || 3)), n = Math.min(30, Math.max(1, +r.rows || 2)); insertHtml('<table><thead><tr>' + Array.from({ length: c }, (_, i) => '<th>' + T('Column ', 'Colonne ') + (i + 1) + '</th>').join('') + '</tr></thead><tbody>' + Array.from({ length: n }, () => '<tr>' + '<td>·</td>'.repeat(c) + '</tr>').join('') + '</tbody></table><p><br></p>'); }, null, 'table'),
      tool('', T('Horizontal line', 'Ligne de séparation'), () => exec('insertHorizontalRule'), '―'),
      tool('', T('Image', 'Image'), () => { const token = 'img-' + Date.now(); ctx.pendingImage = { token, range: lastRange, editable: lastEditable }; ctx.onImage(token); }, null, 'image'),
      h('span', { class: 'tool-sep' }),
      tool('', T('Zone to fill', 'Zone à remplir'), async () => { const range = lastRange; const r = await ask({ title: T('Zone to fill', 'Zone à remplir'), text: T('A blank the reader fills: what should be written there?', 'Un texte à trous : que faut-il écrire à cet endroit ?'), fields: [{ id: 'label', label: T('Hint', 'Indication'), placeholder: T('Name of the product', 'Nom du produit'), required: true }] }); if (r) { lastRange = range; insertHtml('<span class="chip zone" contenteditable="false" data-raw="[?' + esc(r.label.replace(/[\]\n]/g, ' ')) + ']">' + esc(r.label) + '</span>&nbsp;'); } }, '[?]'),
      tool('', T('Automatic zone', 'Zone automatique'), async () => { const range = lastRange; const r = await ask({ title: T('Automatic zone', 'Zone automatique'), text: T('Filled by Corral: doc.title, doc.version, doc.date, org, repo, product.name…', 'Remplie par Corral : doc.title, doc.version, doc.date, org, repo, product.name…'), fields: [{ id: 'key', label: T('Key', 'Clé'), type: 'select', value: 'doc.date', options: ['doc.title', 'doc.ref', 'doc.version', 'doc.date', 'doc.owner', 'doc.status', 'org', 'repo', 'product.name', 'product.description', 'product.version', 'year', 'git.user', 'repo.url', 'repo.issues'] }] }); if (r) { lastRange = range; insertHtml('<span class="chip auto" contenteditable="false" data-raw="[=' + esc(r.key) + ']">' + esc(r.key) + '</span>&nbsp;'); } }, '[=]'),
      h('span', { class: 'grow' }),
      tool('', T('Undo', 'Annuler'), () => exec('undo'), '↶'),
      tool('', T('Redo', 'Rétablir'), () => exec('redo'), '↷'));
  }

  // ---- the editor ----------------------------------------------------------------------------------------------------
  /**
   * `source` from doc:source; `on`: { save(changes), addBlock(after, kind), remove(id), image(token), dirty(n) }.
   * Returns { el, changes(), dirty(), insertImage({ token, rel, data, alt }) }.
   */
  function create(source, on) {
    const dirty = new Map(); // id → { body?, title?, caption?, audience? }
    const ctx = { onImage: on.image, pendingImage: null };
    const mark = (id, patch) => { dirty.set(id, { ...(dirty.get(id) || {}), ...patch }); on.dirty(dirty.size); };
    const editables = new Map();
    const audienceSelect = b => h('select', { class: 'input tool-select', title: T('Who reads this block', 'Qui lit ce bloc'), onchange: e => mark(b.id, { audience: e.target.value }) },
      ...[['', T('Everyone', 'Tous')], ['team', T('Team and above', 'Équipe et plus')], ['internal', T('Internal and audit', 'Interne et audit')], ['audit', T('Audit only', 'Audit seulement')]].map(([v, l]) => h('option', { value: v, selected: (b.audience || '') === v }, l)));
    const blockActions = b => h('div', { class: 'ed-block-act' },
      audienceSelect(b),
      btn('', () => on.addBlock(b.id, 'section'), { icon: 'plus', kind: 'quiet', small: true, title: T('New section after', 'Nouvelle section après') }),
      btn('', () => on.addBlock(b.id, 'schema'), { icon: 'flow', kind: 'quiet', small: true, title: T('New schema after (Mermaid)', 'Nouveau schéma après (Mermaid)') }),
      btn('', () => on.addBlock(b.id, 'library'), { icon: 'layers', kind: 'quiet', small: true, title: T('Schema of the pack after', 'Schéma du pack après') }),
      b.locked ? null : btn('', () => on.remove(b.id), { icon: 'trash', kind: 'quiet', small: true, title: T('Remove the block', 'Retirer le bloc') }));
    const parts = source.blocks.map(b => {
      if (b.kind === 'schema') {
        const preview = h('div', { class: 'ed-mermaid' });
        const draw = async code => {
          const src = /```mermaid\n([\s\S]*?)```/.exec(code)?.[1];
          if (!src || !window.mermaid) { preview.textContent = src ? '' : T('No Mermaid code in this schema.', 'Pas de code Mermaid dans ce schéma.'); return; }
          try { const { svg } = await window.mermaid.render('m' + Math.random().toString(36).slice(2), src); preview.innerHTML = svg; } catch (e) { preview.textContent = T('Mermaid: ', 'Mermaid : ') + String(e.message || e).split('\n')[0]; }
        };
        let timer;
        const area = h('textarea', { class: 'input mono ed-code', rows: Math.min(18, b.body.split('\n').length + 1), spellcheck: 'false', oninput: e => { mark(b.id, { body: e.target.value }); clearTimeout(timer); timer = setTimeout(() => draw(e.target.value), 400); } });
        area.value = b.body.replace(/^\n+/, '').replace(/\s+$/, '');
        setTimeout(() => draw(area.value), 0);
        return h('section', { class: 'ed-block schema' },
          h('div', { class: 'ed-block-h' }, ic('flow'), h('input', { class: 'input ed-caption', value: b.caption, placeholder: T('Caption', 'Légende'), oninput: e => mark(b.id, { caption: e.target.value }) }), blockActions(b)),
          h('div', { class: 'ed-schema' }, area, preview));
      }
      const box = toHtml(b.body, source.images);
      const editable = h('div', { class: 'wysiwyg', contenteditable: b.locked ? 'false' : 'true', spellcheck: 'true', 'data-keep': '1', 'data-block': b.id, oninput: () => mark(b.id, { body: null }) });
      editable.append(...box.childNodes);
      editables.set(b.id, editable);
      // a zone: click to write its value in place (it becomes ordinary text)
      editable.addEventListener('click', async e => {
        const chip = e.target.closest?.('.chip.zone');
        if (!chip || b.locked) return;
        const r = await ask({ title: T('Fill the zone', 'Remplir la zone'), text: chip.textContent, fields: [{ id: 'v', label: T('Value', 'Valeur'), required: true }] });
        if (!r) return;
        chip.replaceWith(document.createTextNode(r.v));
        mark(b.id, { body: null });
      });
      // pasted content comes in as plain text (no foreign styles)
      editable.addEventListener('paste', e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });
      return h('section', { class: 'ed-block' + (b.locked ? ' locked' : '') },
        h('div', { class: 'ed-block-h' }, ic(b.type === 'cover' ? 'docs' : 'edit'), b.type === 'cover' ? h('span', { class: 'strong' }, T('Cover (filled by Corral)', 'Page de garde (remplie par Corral)')) : h('input', { class: 'input ed-caption', value: b.title, placeholder: T('Title of the block (navigation)', 'Titre du bloc (navigation)'), oninput: e => mark(b.id, { title: e.target.value }) }), blockActions(b)),
        editable);
    });
    const el = h('div', { class: 'editor' }, toolbar(ctx), h('div', { class: 'ed-blocks' }, ...parts));
    return {
      el,
      dirty: () => dirty.size,
      changes() {
        const out = {};
        for (const [id, c] of dirty) {
          const o = { ...c };
          if ('body' in c && c.body === null) o.body = toMarkdown(editables.get(id));
          out[id] = o;
        }
        return out;
      },
      insertImage({ token, rel, data, alt }) {
        if (!ctx.pendingImage || ctx.pendingImage.token !== token) return;
        lastRange = ctx.pendingImage.range; lastEditable = ctx.pendingImage.editable;
        insertHtml('<img src="' + esc(data || rel) + '" data-src="' + esc(rel) + '" alt="' + esc(alt || '') + '">');
        ctx.pendingImage = null;
      },
    };
  }

  return { create, toHtml, toMarkdown };
};
