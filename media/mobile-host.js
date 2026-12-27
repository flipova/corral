'use strict';
/*
 * Corral with the computer off. The screens send the same messages; this answers those that only need the forge, with
 * the modules of Corral itself (window.corralModules: core/remote.cjs, core/fleetforge.cjs, core/monitor.cjs), shows the
 * last state known for the others, and says which ones have to wait for the computer.
 */
window.corralPhoneHost = ({ T, emit, ask, tell, cache, pack, openUrl }) => {
  // ---- the modules of Corral, in a browser ----------------------------------------------------------------------------
  const loaded = {};
  const absent = name => new Proxy(function () {}, { get: (_t, k) => (k === 'then' || typeof k === 'symbol' ? undefined : absent(name)), apply() { throw Error(name + ': ' + T('needs the computer', 'a besoin de l’ordinateur')); } });
  // github-rate.cjs only keys its memory by credential with it: the credential itself does as well, it stays in memory
  const builtin = { 'node:crypto': new Proxy({ createHash: () => { let v = ''; const o = { update: x => { v += x; return o; }, digest: () => v }; return o; } }, { get: (o, k) => o[k] || absent('crypto') }) };
  const load = file => {
    if (loaded[file]) return loaded[file].exports;
    const module = loaded[file] = { exports: {} };
    const dir = file.split('/').slice(0, -1).join('/');
    window.corralModules[file](id => (id.startsWith('./') ? load(dir + id.slice(1)) : builtin[id] || absent(id)), module, module.exports);
    return module.exports;
  };
  // forge.mjs encodes a few bodies with it
  window.Buffer ||= { from: (x, enc = 'utf8') => ({ toString(to = 'utf8') {
    const bytes = enc === 'utf8' ? new TextEncoder().encode(x) : Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    if (to === 'utf8') return new TextDecoder().decode(bytes);
    const b = btoa(Array.from(bytes, c => String.fromCharCode(c)).join(''));
    return to === 'base64url' ? b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : b;
  } }) };

  const usable = () => !!pack()?.repos;
  const place = r => (r.host + '/' + r.org).toLowerCase();
  // a browser hides why a request failed: no network, or a forge that does not answer pages (CORS)
  const request = async (url, init) => { try { return await fetch(url, { ...init, credentials: 'omit' }); } catch (e) { if (e.name === 'TimeoutError') throw Error(T('The forge does not answer.', 'La forge ne répond pas.')); throw Error(!navigator.onLine ? T('No network.', 'Pas de réseau.') : new URL(url).host + T(' refuses requests from a page (CORS), or is unreachable.', ' refuse les requêtes d’une page (CORS), ou est injoignable.')); } };
  let fleet = null, fleetOf = null;
  const forge = () => {
    const p = pack();
    if (fleetOf !== p) {
      fleetOf = p;
      load('core/environments.cjs').use(() => p.env.CORRAL_ENVIRONMENTS);
      fleet = load('core/fleetforge.cjs').createFleetForge({ env: () => p.env, processEnv: {}, forgeTypes: () => p.types, secrets: { get: async () => undefined }, starterOrigin: async () => '', request,
        workAccount: async w => { const token = p.tokens[place(w)] || p.tokens[w.host.toLowerCase()]; return token ? { token, source: 'phone' } : null; } });
    }
    return fleet;
  };
  const clientOf = async r => forge().client(await forge().adapter(r.host, r.org));
  const connect = r => load('core/remote.cjs').connect('https://' + r.host + '/' + r.org + '/' + r.repo + '.git', { types: pack().types, apiUrl: r.host === pack().env.CORRAL_HOST ? pack().env.CORRAL_API_URL || '' : '', tokenFor: async () => pack().tokens[place(r)] || pack().tokens[r.host.toLowerCase()], request });
  const mayWrite = () => { if (pack().policy) throw Error(T('This workspace has a Corral policy: it is checked on the computer, so nothing is changed without it.', 'Cet espace a une politique Corral : elle se vérifie sur l’ordinateur, rien n’est donc modifié sans lui.')); };

  // ---- the current repository ------------------------------------------------------------------------------------------
  let selected = '';
  const repoOf = id => { const name = (cache.get('state')?.repositories || []).find(r => r.id === id)?.name; const r = name && pack()?.repos?.[name]; return r ? { ...r, name } : null; };
  function state(requestId) {
    const last = cache.get('state');
    if (!last) return;
    if (!last.repositories.some(r => r.id === selected)) selected = '';
    const kept = selected ? cache.get('state|' + selected) : null;
    emit({ ...last, selected, state: kept?.state || (selected ? { branch: '', upstream: '', ahead: 0, behind: 0, files: [], branches: [] } : null), configs: kept?.configs || [], flow: kept?.flow || last.flow, error: '', requestId });
  }

  // ---- plugins ---------------------------------------------------------------------------------------------------------
  const NEEDS = { forgeInfo: 'forge', forgeCall: 'forge' };
  async function plugin(id, command, args, line) {
    const p = pack().plugins.find(x => x.id === id);
    if (!p) throw Error(T('This plugin uses the computer: it will work when it is back.', 'Ce plugin utilise l’ordinateur : il marchera à son retour.'));
    const name = p.manifest.name;
    const repo = n => { const r = pack().repos[n]; if (!r) throw Error(n + ': ' + T('no origin known', 'pas d’origine connue')); return r; };
    const calls = {
      out: ({ text }) => { line(text); },
      fleet: () => Object.entries(pack().repos).map(([n, r]) => ({ name: n, dir: '/' + n, cloned: true, enabled: r.enabled, branch: r.branch })),
      env: ({ key }) => (/TOKEN|SECRET|KEY|PASSWORD/i.test(key) ? '' : pack().env[key] ?? ''),
      pick: async ({ items, options }) => { const i = await ask('pick', { title: options?.title || name, items: items.map(x => (typeof x === 'object' ? { label: String(x.label), description: x.description || '' } : { label: String(x) })) }); return i?.length ? items[i[0]] : null; },
      input: ({ prompt, value }) => ask('input', { title: name, prompt, value: value || '' }).then(v => v ?? ''),
      confirm: ({ message, detail }) => ask('message', { text: name + ' · ' + message, detail: detail || '', buttons: [T('Continue', 'Continuer')] }).then(i => i === 0),
      offerLink: ({ url, label }) => { if (/^https:\/\//.test(url)) openUrl(url, label); return true; },
      storageGet: ({ key }) => { try { return JSON.parse(localStorage.getItem('corral.plugin.' + id + '.' + key)); } catch { return null; } },
      storageSet: ({ key, value }) => { try { localStorage.setItem('corral.plugin.' + id + '.' + key, JSON.stringify(value)); } catch { /* full */ } },
      forgeInfo: async ({ repo: n }) => { const r = repo(n); const w = await forge().adapter(r.host, r.org); const web = w.web + '/' + r.org + '/' + r.repo; return { kind: w.kind, label: w.label, host: r.host, org: r.org, repo: r.repo, web, settings: web, environments: true, orgLevel: false, caps: [...w.forge.caps] }; },
      forgeCall: ({ repo: n, route, method = 'GET', body }) => { if (method.toUpperCase() !== 'GET') mayWrite(); return forge().ciCall(repo(n), String(route || ''), { method: method.toUpperCase(), body }); },
    };
    const worker = new Worker('/app/sandbox.js?v=' + document.body.dataset.version);
    try {
      return await new Promise((resolve, reject) => {
        const { port1, port2 } = new MessageChannel();
        const timer = setTimeout(() => reject(Error(T('The plugin took too long.', 'Le plugin a mis trop de temps.'))), 10 * 60000);
        port1.onmessage = async ({ data: m }) => {
          if (m.type === 'result') { clearTimeout(timer); resolve(m.value); return; }
          if (m.type === 'error') { clearTimeout(timer); reject(Error(/NEEDS_COMPUTER/.test(m.message) ? T('This needs the computer.', 'Ceci a besoin de l’ordinateur.') : m.message)); return; }
          if (m.type !== 'call') return;
          try {
            if (!Object.hasOwn(calls, m.method)) throw Error('NEEDS_COMPUTER ' + m.method);
            if (NEEDS[m.method] && !(p.manifest.permissions || []).includes(NEEDS[m.method])) throw Error('Permission ' + NEEDS[m.method] + ' is not declared.');
            port1.postMessage({ type: 'reply', id: m.id, value: await calls[m.method](m.params || {}) });
          } catch (e) { port1.postMessage({ type: 'reply', id: m.id, error: e.message }); }
        };
        worker.onerror = e => { clearTimeout(timer); reject(Error(e.message || 'sandbox')); };
        worker.postMessage({ runner: window.corralPluginRunner, files: p.files, main: p.manifest.main.replace(/^\.\//, ''), plugin: id, command, args, version: pack().version }, [port2]);
      });
    } finally { worker.terminate(); }
  }

  // ---- messages ---------------------------------------------------------------------------------------------------------
  /** Lists answered by the last state known: what is asked → what the computer answered. */
  const KEPT = { 'term:help': 'term:commands', 'script:list': 'scripts', 'conform:get': 'conformity:all', 'guide:history': 'history', 'env:state': 'env', 'look:catalog': 'look:catalog', 'out:list': 'outputs', 'plugin:list': 'plugins', 'plugin:repo': 'plugins:repo', 'connector:list': 'connectors', 'fleet:refresh': 'fleet', 'branch:list': 'branches', 'release:info': 'release:info', 'doc:list': 'docs', 'pack:status': 'pack', 'starter:files': 'starterFiles', 'starter:git': 'starter:git' };
  const LISTS = ['pipelines', 'releases', 'issues', 'pullRequests', 'runners'];
  /** What can wait for the computer: it asks nothing that is only known now, and carries no secret. */
  const LATER = /^(sync|start|save|publish|quickPush|review|afterMerge|stage|unstage|deleteMarked|generateWorkflow|syncManifests|generateDocsSite|prepareDelivery|term:run|script:run|plugin:run|fleet:(fetch|pull|clone|cloneAll|toggle|add|move)|conform:(all|check|fix)|branch:(switch|publish|fetch|prune|create|rename|delete)|bots:tidy|release:fetch|doc:consolidate)$/;
  const QUIET = /^(inspectCI|diagnostics|ai:|starter:|doc:|pack:|look:|config|library|translation|inventory|docView|branch:|release:|out:|fleet:remote$|ghStatus|ready|refresh|saveFlow|lang|vault:keys|term:complete)/;

  async function dispatch(r, f) {
    mayWrite();
    const c = await clientOf(r);
    const names = ((await c.call('/repos/' + r.org + '/' + r.repo + '/branches?per_page=100')) || []).map(b => b.name).sort((a, b) => (b === r.branch) - (a === r.branch));
    const b = await ask('pick', { title: T('Branch', 'Branche'), items: names.map(label => ({ label })) });
    if (!b?.length) return null;
    let file;
    if (f.id !== 'gitlab') {
      const list = await f.workflows();
      const w = await ask('pick', { title: 'Workflow', items: list.map(x => ({ label: x.name, description: x.path || '' })) });
      if (!w?.length) return null;
      file = String(list[w[0]].path || list[w[0]].id).split('/').pop();
    }
    if (await ask('message', { text: T('Run ', 'Lancer ') + (file || 'pipeline') + ' · ' + names[b[0]] + ' ?', buttons: [T('Run', 'Lancer')] }) !== 0) return null;
    await f.dispatch(names[b[0]], file);
    return f.pipelines();
  }
  async function issue(f) {
    mayWrite();
    const title = await ask('input', { title: T('New issue', 'Nouveau ticket'), prompt: T('Title', 'Titre') });
    if (!title?.trim()) return null;
    const body = await ask('input', { title, prompt: T('Description', 'Description'), many: true });
    if (body === null || body === undefined) return null;
    await f.createIssue(title.trim(), body);
    return f.issues();
  }

  /** Answers a message: true, or 'later' (it can wait for the computer), or 'no' (it cannot). */
  async function handle(m) {
    const reply = x => emit({ ...x, requestId: m.requestId });
    if (m.type === 'select') { selected = m.id || ''; state(m.requestId); reply({ type: 'idle' }); return true; }
    if (m.type === 'ready' || m.type === 'refresh') { selected ||= cache.get('state')?.selected || ''; state(m.requestId); reply({ type: 'idle' }); return true; }
    if (KEPT[m.type]) {
      const last = cache.get(KEPT[m.type] + (m.dir ? '|' + m.dir : ''));
      if (last) emit(last);
      return true;
    }
    if (m.type === 'open:url') { openUrl(m.url); return true; }
    if (m.type === 'mobile:state' || m.type === 'sync:look') return true;
    const direct = LISTS.includes(m.type) || ['dispatch', 'createIssue', 'pipelineLog', 'watch:list', 'watch:act', 'plugin:call'].includes(m.type) || (m.type === 'plugin:run' && pack()?.plugins?.some(p => p.id === m.id));
    if (!direct) { if (QUIET.test(m.type) && !LATER.test(m.type)) { reply({ type: 'idle' }); return true; } if (m.requestId) reply({ type: 'idle' }); return LATER.test(m.type) ? 'later' : 'no'; }
    if (!usable()) {
      const text = T('The computer is off, and this phone may not act without it (Corral on the computer, screen Phone).', 'L’ordinateur est éteint, et ce téléphone ne peut pas agir sans lui (Corral sur l’ordinateur, écran Téléphone).');
      if (m.type === 'watch:list') emit({ type: 'watch', rows: [], at: Date.now(), error: text, machine: null }); else if (m.requestId) { reply({ type: 'error', message: text }); reply({ type: 'idle' }); } else tell(text, 'bad');
      if (m.type.startsWith('plugin:')) emit({ type: 'plugin:done', id: m.id, command: m.command });
      return true;
    }
    if (m.type.startsWith('plugin:')) {
      try {
        const args = Object.fromEntries(Object.entries(m.args || {}).map(([k, v]) => [k, typeof v === 'string' ? v : m.type === 'plugin:call' ? JSON.stringify(v) : String(v)]));
        const value = await plugin(m.id, m.command, args, text => emit({ type: 'plugin:progress', id: m.id, command: m.command, text: String(text).slice(0, 200), tone: '' }));
        emit({ type: 'plugin:result', id: m.id, command: m.command, value, ...(m.type === 'plugin:call' ? { quiet: true, callId: m.callId } : {}) });
      } catch (e) { tell(m.id + ' · ' + e.message, 'bad'); emit({ type: 'plugin:result', id: m.id, command: m.command, error: e.message, ...(m.type === 'plugin:call' ? { quiet: true, callId: m.callId } : {}) }); emit({ type: 'plugin:done', id: m.id, command: m.command }); }
      return true;
    }
    const monitor = load('core/monitor.cjs');
    if (m.type === 'watch:list') {
      const names = m.repo ? [m.repo] : Object.keys(pack().repos).filter(n => pack().repos[n].enabled);
      const rows = await monitor.lookAll(names.filter(n => pack().repos[n]).map(n => ({ repo: n, remote: pack().repos[n], client: () => clientOf(pack().repos[n]) })), row => emit({ type: 'watch:row', row }));
      if (!m.repo) emit({ type: 'watch', rows, at: Date.now(), machine: null });
      return true;
    }
    if (m.type === 'watch:act') {
      const r = pack().repos[m.repo], a = monitor.ACTIONS[m.action];
      try {
        mayWrite();
        if (await ask('message', { text: a[document.documentElement.lang === 'fr' ? 'fr' : 'en'] + ' · ' + m.repo + ' ?', detail: String(m.title || ''), buttons: [a[document.documentElement.lang === 'fr' ? 'fr' : 'en']] }) !== 0) return true;
        await monitor.act(r, await clientOf(r), m); tell(m.repo + ' · ' + T('done', 'fait'), 'ok');
        emit({ type: 'watch:row', row: await monitor.look(m.repo, r, await clientOf(r)) });
      } catch (e) { tell(m.repo + ' · ' + e.message, 'bad'); } finally { emit({ type: 'watch:done', key: m.key }); }
      return true;
    }
    try {
      const r = repoOf(m.repoId || selected);
      if (!r) throw Error(T('This repository is not known on the phone.', 'Ce dépôt n’est pas connu du téléphone.'));
      const f = await connect(r);
      if (m.type === 'pipelineLog') { const text = await f.pipelineLog(m.id ?? m.runId); emit({ type: 'mobile:file', name: 'log', path: '', text, editable: false }); }
      else if (m.type === 'dispatch') { const data = await dispatch(r, f); if (data) reply({ type: 'results', section: 'pipelines', data }); }
      else if (m.type === 'createIssue') { const data = await issue(f); if (data) reply({ type: 'results', section: 'issues', data }); }
      else reply({ type: 'results', section: m.type, data: await f[m.type](), ...(m.type === 'runners' ? { runnerOverview: { provider: f.label, errors: [], routing: null, monitoring: null, services: [] } } : {}) });
    } catch (e) { reply({ type: 'error', message: e.message }); }
    reply({ type: 'idle' });
    return true;
  }
  return { handle, select: id => { selected = id; }, selected: () => selected, usable };
};
