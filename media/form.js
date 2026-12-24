// The form view of a Corral JSON file: every key of its contract, filled or not, with what it does and its problems.
// It holds no state of its own: the document is the truth, every change is sent back as the whole new value.
(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  const app = document.getElementById('app');
  let schema = null, data = null, file = '', fr = false, parseError = '', openSet = new Set(['']);
  const T = (en, frText) => (fr ? frText : en);

  // ---- tiny DOM helper
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return el;
  }

  // ---- values
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const typeOf = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);
  const kindOf = (s) => {
    if (!s) return 'any';
    if (s.enum) return 'enum';
    if (s.type === 'array') return s.items?.enum ? 'set' : s.items?.type === 'object' ? 'objects' : 'list';
    if (s.type === 'object') return s.properties ? 'object' : 'map';
    return s.type || 'any';
  };
  /** A schema for a value without contract: from its shape. */
  const infer = (v) => (Array.isArray(v) ? { type: 'array', items: v.length && isObj(v[0]) ? { type: 'object' } : { type: typeof v[0] === 'number' ? 'number' : 'string' } } : isObj(v) ? { type: 'object', additionalProperties: {} } : { type: typeOf(v) });
  const emptyOf = (s) => (s.default !== undefined ? clone(s.default) : { object: {}, map: {}, list: [], set: [], objects: [], boolean: false, number: 0, string: '', enum: s.enum?.[0] }[kindOf(s)] ?? '');

  /** The problems of a value against its contract (for this key only; nested keys say their own). */
  function problems(s, v, required) {
    if (v === undefined) return required ? [T('required', 'obligatoire')] : [];
    const k = kindOf(s);
    const want = { object: 'object', map: 'object', list: 'array', set: 'array', objects: 'array', string: 'string', number: 'number', boolean: 'boolean' }[k];
    if (want && typeOf(v) !== want) return [T('expected ', 'attendu : ') + ({ object: T('an object', 'un objet'), array: T('a list', 'une liste'), string: T('text', 'du texte'), number: T('a number', 'un nombre'), boolean: 'true / false' }[want])];
    const out = [];
    if (k === 'enum' && !s.enum.includes(v)) out.push(T('one of ', 'une valeur parmi ') + s.enum.join(', '));
    if (k === 'set') for (const x of v) if (!s.items.enum.includes(x)) out.push(T('unknown: ', 'inconnu : ') + x);
    if (k === 'number' && s.minimum !== undefined && v < s.minimum) out.push('≥ ' + s.minimum);
    if (k === 'number' && s.maximum !== undefined && v > s.maximum) out.push('≤ ' + s.maximum);
    if (k === 'string' && s.pattern && v !== '') { try { if (!new RegExp(s.pattern).test(v)) out.push(T('does not match ', 'ne correspond pas à ') + s.pattern); } catch { /* bad pattern */ } }
    return out;
  }
  function countProblems(s, v, required) {
    let n = problems(s, v, required).length;
    if (v === undefined || !s) return n;
    const k = kindOf(s);
    if (k === 'object' && isObj(v)) for (const [key, p] of Object.entries(s.properties)) n += countProblems(p, v[key], (s.required || []).includes(key));
    if (k === 'map' && isObj(v) && s.additionalProperties && typeof s.additionalProperties === 'object') for (const x of Object.values(v)) n += countProblems(s.additionalProperties, x, false);
    if (k === 'objects' && Array.isArray(v)) for (const x of v) n += countProblems(s.items, x, false);
    return n;
  }

  // ---- edits: the whole value goes back to the document
  function commit() { vscode.postMessage({ type: 'edit', data }); render(); }
  /** Sets (or removes, with undefined) the value at a path of keys and indexes. */
  function setAt(pathKeys, value) {
    if (!pathKeys.length) { data = value; return commit(); }
    let o = data;
    for (const k of pathKeys.slice(0, -1)) o = o[k];
    const last = pathKeys[pathKeys.length - 1];
    if (value === undefined) { if (Array.isArray(o)) o.splice(last, 1); else delete o[last]; }
    else o[last] = value;
    commit();
  }
  const getAt = (pathKeys) => pathKeys.reduce((o, k) => (o == null ? undefined : o[k]), data);
  let timer = null;
  /** Text typed: written after a short pause, without redrawing under the cursor. */
  function typed(pathKeys, value) {
    clearTimeout(timer);
    let o = data;
    for (const k of pathKeys.slice(0, -1)) o = o[k];
    o[pathKeys[pathKeys.length - 1]] = value;
    timer = setTimeout(() => { timer = null; vscode.postMessage({ type: 'edit', data }); }, 350);
  }

  // ---- controls
  const desc = (s) => (s?.description ? h('div', { class: 'desc' }, s.description) : null);
  const removeBtn = (pathKeys, label) => h('button', { class: 'icon', title: label || T('Remove this key', 'Retirer cette clé'), onclick: () => setAt(pathKeys, undefined) }, '×');

  function scalar(s, v, pathKeys) {
    const k = kindOf(s);
    const unset = v === undefined;
    if (k === 'enum' || k === 'boolean') {
      const options = k === 'boolean' ? [true, false] : s.enum;
      const sel = h('select', { onchange: (e) => setAt(pathKeys, e.target.value === '' ? undefined : JSON.parse(e.target.value)) },
        h('option', { value: '' }, T('· not set', '· non défini') + (s.default !== undefined ? T(' (default ', ' (par défaut ') + JSON.stringify(s.default) + ')' : '')),
        ...options.map((o) => h('option', { value: JSON.stringify(o), selected: !unset && o === v }, String(o))));
      return sel;
    }
    if (k === 'number') return h('input', { type: 'number', value: unset ? '' : String(v), placeholder: s.default !== undefined ? String(s.default) : '', min: s.minimum, max: s.maximum, onchange: (e) => setAt(pathKeys, e.target.value === '' ? undefined : Number(e.target.value)) });
    const long = typeof v === 'string' && (v.length > 80 || v.includes('\n'));
    const attrs = { value: unset ? '' : String(v), placeholder: s.default !== undefined && s.default !== '' ? String(s.default) : T('not set', 'non défini'), oninput: (e) => (getAt(pathKeys.slice(0, -1)) !== undefined ? typed(pathKeys, e.target.value) : null), onchange: (e) => setAt(pathKeys, e.target.value) };
    return long ? h('textarea', { ...attrs, rows: 3 }) : h('input', { type: 'text', ...attrs, class: s.pattern ? 'mono' : '' });
  }

  function listControl(s, v, pathKeys) {
    const items = Array.isArray(v) ? v : [];
    const num = s.items?.type === 'number';
    const add = h('input', { type: num ? 'number' : 'text', placeholder: T('add, then Enter', 'ajouter, puis Entrée'), onkeydown: (e) => { if (e.key === 'Enter' && e.target.value.trim() !== '') setAt(pathKeys, [...items, num ? Number(e.target.value) : e.target.value.trim()]); } });
    return h('div', { class: 'chips' }, ...items.map((x, i) => h('span', { class: 'chip' }, String(x), h('button', { class: 'icon', title: T('Remove', 'Retirer'), onclick: () => setAt(pathKeys, items.filter((_, j) => j !== i)) }, '×'))), add);
  }

  function setControl(s, v, pathKeys) {
    const chosen = new Set(Array.isArray(v) ? v : []);
    return h('div', { class: 'chips' }, ...s.items.enum.map((o) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: chosen.has(o), onchange: (e) => { const next = s.items.enum.filter((x) => (x === o ? e.target.checked : chosen.has(x))); setAt(pathKeys, next); } }), String(o))));
  }

  function rawControl(v, pathKeys) {
    const box = h('textarea', { class: 'mono', rows: Math.min(10, JSON.stringify(v, null, 2).split('\n').length + 1), value: JSON.stringify(v, null, 2) });
    const err = h('div', { class: 'problem' });
    box.addEventListener('change', () => { try { setAt(pathKeys, JSON.parse(box.value)); } catch (e) { err.textContent = T('Not valid JSON: ', 'JSON invalide : ') + e.message; } });
    return h('div', null, box, err);
  }

  /** One key: its label, what it does, its value or "not set", its problems. */
  function field(key, s, v, pathKeys, { required = false, removable = true, keyEditor = null } = {}) {
    s = s || infer(v);
    const k = kindOf(s);
    const unset = v === undefined;
    const errs = problems(s, v, required);
    const badShape = errs.length && v !== undefined && /^(expected|attendu)/.test(errs[0]);
    const nested = !badShape && ['object', 'map', 'objects'].includes(k);
    const id = pathKeys.join('.');
    const head = h('div', { class: 'head' },
      keyEditor || h('span', { class: 'key' }, key),
      required ? h('span', { class: 'req', title: T('required', 'obligatoire') }, '*') : null,
      unset ? h('span', { class: 'tag' }, T('not set', 'non défini')) : null,
      nested && !unset ? h('span', { class: 'count' }, k === 'objects' ? v.length + T(' item(s)', ' élément(s)') : Object.keys(v).length + T(' key(s)', ' clé(s)')) : null,
      h('span', { class: 'grow' }),
      unset ? h('button', { class: 'small', onclick: () => { openSet.add(id); setAt(pathKeys, emptyOf(s)); } }, s.default !== undefined ? T('Set (default)', 'Définir (par défaut)') : T('Set', 'Définir'))
        : removable ? removeBtn(pathKeys) : null);
    let body = null;
    if (badShape) body = rawControl(v, pathKeys);
    else if (!unset || ['enum', 'boolean', 'number', 'string', 'any'].includes(k)) {
      if (k === 'object') body = objectBody(s, v, pathKeys);
      else if (k === 'map') body = mapBody(s, v, pathKeys);
      else if (k === 'objects') body = objectsBody(s, v, pathKeys);
      else if (k === 'list') body = listControl(s, v, pathKeys);
      else if (k === 'set') body = setControl(s, v, pathKeys);
      else if (k === 'any') body = unset ? null : rawControl(v, pathKeys);
      else body = scalar(s, v, pathKeys);
    }
    if (nested && !unset) {
      const d = h('details', { class: 'group' + (errs.length ? ' bad' : ''), open: openSet.has(id) || pathKeys.length < 2 || countProblems(s, v, required) > 0, ontoggle: (e) => (e.target.open ? openSet.add(id) : openSet.delete(id)) },
        h('summary', null, head), desc(s), body);
      return d;
    }
    return h('div', { class: 'field' + (errs.length ? ' bad' : '') + (unset ? ' unset' : '') }, head, desc(s), body, ...errs.map((e) => h('div', { class: 'problem' }, e)));
  }

  function objectBody(s, v, pathKeys) {
    const o = isObj(v) ? v : {};
    const known = Object.entries(s.properties || {});
    const extra = Object.keys(o).filter((k) => !(k in (s.properties || {})) && !k.startsWith('$'));
    return h('div', { class: 'fields' },
      ...known.filter(([k]) => !k.startsWith('$')).map(([k, p]) => field(k, p, o[k], [...pathKeys, k], { required: (s.required || []).includes(k) })),
      extra.length ? h('div', { class: 'extra' }, h('div', { class: 'desc' }, T('Keys outside the contract (no tool reads them, or a newer Corral does):', 'Clés hors du contrat (aucun outil ne les lit, ou un Corral plus récent) :')),
        ...extra.map((k) => field(k, null, o[k], [...pathKeys, k]))) : null);
  }

  function mapBody(s, v, pathKeys) {
    const o = isObj(v) ? v : {};
    const of = s.additionalProperties && typeof s.additionalProperties === 'object' && Object.keys(s.additionalProperties).length ? s.additionalProperties : null;
    const label = s['x-key'] || T('key', 'clé');
    const suggestions = (s['x-keys'] || []).filter((k) => !(k in o));
    const listId = 'k' + Math.random().toString(36).slice(2);
    const name = h('input', { type: 'text', placeholder: T('new ', 'nouvelle entrée : ') + label, list: listId });
    const add = () => { const k = name.value.trim(); if (!k || k in o) return; openSet.add([...pathKeys, k].join('.')); setAt([...pathKeys, k], of ? emptyOf(of) : ''); };
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
    const rename = (from) => h('input', { type: 'text', class: 'key-edit', value: from, title: T('Rename', 'Renommer'), onchange: (e) => {
      const to = e.target.value.trim();
      if (!to || to === from || to in o) { e.target.value = from; return; }
      const next = {}; for (const [k, x] of Object.entries(o)) next[k === from ? to : k] = x;
      setAt(pathKeys, next);
    } });
    return h('div', { class: 'fields' },
      ...Object.entries(o).filter(([k]) => !k.startsWith('$')).map(([k, x]) => field(k, of, x, [...pathKeys, k], { keyEditor: rename(k) })),
      h('div', { class: 'add' }, name, h('datalist', { id: listId }, ...suggestions.map((k) => h('option', { value: k }))), h('button', { class: 'small', onclick: add }, T('Add ', 'Ajouter ') + label)),
      of?.description ? h('div', { class: 'desc' }, T('Each ', 'Chaque ') + label + ' : ' + of.description) : null);
  }

  function objectsBody(s, v, pathKeys) {
    const list = Array.isArray(v) ? v : [];
    const item = s.items || { type: 'object' };
    return h('div', { class: 'fields' },
      ...list.map((x, i) => h('div', { class: 'item' },
        h('div', { class: 'head' }, h('span', { class: 'key' }, '#' + (i + 1)), h('span', { class: 'grow' }),
          i > 0 ? h('button', { class: 'icon', title: T('Move up', 'Monter'), onclick: () => { const n = [...list]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; setAt(pathKeys, n); } }, '↑') : null,
          removeBtn([...pathKeys, i], T('Remove this item', 'Retirer cet élément'))),
        item.properties ? objectBody(item, x, [...pathKeys, i]) : rawControl(x, [...pathKeys, i]))),
      h('button', { class: 'small', onclick: () => setAt(pathKeys, [...list, item.properties ? Object.fromEntries((item.required || []).map((k) => [k, emptyOf(item.properties[k])])) : {}]) }, T('Add an item', 'Ajouter un élément')));
  }

  // ---- the page
  function render() {
    const scroll = window.scrollY;
    const s = schema || infer(isObj(data) ? data : {});
    const n = parseError ? 0 : countProblems(s, data, false);
    app.replaceChildren(
      h('header', null,
        h('div', null, h('h1', null, file), h('div', { class: 'desc' }, schema?.description || T('No contract for this file: its keys are shown by the shape of their values.', 'Pas de contrat pour ce fichier : ses clés sont montrées selon la forme de leurs valeurs.'))),
        h('span', { class: 'grow' }),
        parseError ? null : h('span', { class: n ? 'badge bad' : 'badge ok' }, n ? n + T(' problem(s)', ' problème(s)') : T('valid', 'valide')),
        h('button', { onclick: () => vscode.postMessage({ type: 'json' }) }, T('Edit as JSON', 'Éditer en JSON'))),
      parseError ? h('div', { class: 'field bad' }, h('div', { class: 'problem' }, T('The file is not valid JSON: ', 'Le fichier n’est pas un JSON valide : ') + parseError), h('div', { class: 'desc' }, T('Fix it as JSON first; the form comes back by itself.', 'Corrigez-le d’abord en JSON ; le formulaire revient de lui-même.')))
        : !isObj(data) ? rawControl(data, [])
          : schema ? objectBody(s, data, []) : mapBody({ type: 'object', additionalProperties: {} }, data, []),
      schema ? h('footer', { class: 'desc' }, T('Every key of the contract is listed, set or not; "not set" keys take their default. The same contract checks the JSON view (hover and completion).', 'Toutes les clés du contrat sont listées, définies ou non ; une clé « non définie » prend sa valeur par défaut. Le même contrat vérifie la vue JSON (survol et complétion).')) : null);
    window.scrollTo(0, scroll);
  }

  function load(text) {
    try { data = text.trim() ? JSON.parse(text) : {}; parseError = ''; } catch (e) { parseError = e.message; }
    render();
  }

  window.addEventListener('message', (e) => {
    const m = e.data;
    if (m.type === 'init') { schema = m.schema; file = m.file; fr = m.lang === 'fr'; load(m.text); }
    else if (m.type === 'text') {
      // an edit from the JSON view (or an undo): the form follows, unless a field is being typed in
      if (document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) && timer) return;
      load(m.text);
    }
  });
  vscode.postMessage({ type: 'ready' });
})();
