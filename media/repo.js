'use strict';
/*
 * The screens of one repository, drawn with the kit of corral.js: changes, branches (list, graph, compare), pull
 * requests, issues, pipelines, releases, documents (templates of the assets pack, zones to fill), flows, security,
 * project files, repository tools and integrations.
 *
 * Two channels: the requests of the repository engine of the extension (`select`, `sync`, `pipelines`…, answered by
 * `state`, `results`, `error`, `idle`) and the host messages (`branch:…`, `release:…`, `doc:…`, `pack:…`).
 * A request already waiting is never sent twice; results go to the screen that asked.
 */
window.corralRepo = kit => {
  const { h, ic, T, post, btn, state, tag, panel, rows, row, empty, note, tabs, segmented, field, menuBtn, ask, toast, ago } = kit;
  const lang = kit.lang;
  // when to use each type of work, unless corral.work.json says it (typeDescriptions): Conventional Commits
  const TYPE_HELP = {
    feat: ['A new capability for the users. Releases as a minor version.', 'Une nouvelle possibilité pour les utilisateurs. Donne une version mineure.'],
    fix: ['A defect corrected: the behaviour becomes the intended one. Releases as a patch version.', 'Un défaut corrigé : le comportement redevient celui prévu. Donne une version corrective.'],
    hotfix: ['An urgent fix, pushed straight to the default branch: no work branch, no pull request. Releases as a patch version.', 'Un correctif urgent, poussé directement sur la branche par défaut : ni branche de travail, ni pull request. Donne une version corrective.'],
    docs: ['Documentation only (README, docs/, comments): no code that runs changes.', 'Documentation seulement (README, docs/, commentaires) : aucun code exécuté ne change.'],
    refactor: ['The code is reorganized, the behaviour stays the same (no feature, no fix).', 'Le code est réorganisé, le comportement reste le même (ni fonctionnalité, ni correction).'],
    test: ['Tests added or corrected, nothing else.', 'Des tests ajoutés ou corrigés, rien d’autre.'],
    chore: ['Upkeep that ships nothing to the users: dependencies, tooling, settings, clean-up.', 'De l’entretien sans effet pour les utilisateurs : dépendances, outillage, réglages, ménage.'],
    ci: ['The pipeline: ci/ci.yml, the generated workflow, the scripts of the CI.', 'Le pipeline : ci/ci.yml, le workflow généré, les scripts de la CI.'],
    perf: ['Faster or lighter, same behaviour.', 'Plus rapide ou plus léger, même comportement.'],
    build: ['How the project is built or packaged (bundler, compiler, packaging).', 'La façon dont le projet est construit ou empaqueté (bundler, compilateur, paquets).'],
    style: ['Formatting only (spaces, quotes, order): no change of meaning.', 'Mise en forme seulement (espaces, guillemets, ordre) : aucun changement de sens.'],
    revert: ['Undoes an earlier commit (git revert).', 'Annule un commit précédent (git revert).'],
  };
  const typeHelp = (work, type) => {
    const d = work?.typeDescriptions?.[type];
    if (typeof d === 'string' && d.trim()) return d;
    if (d && typeof d === 'object') return d[lang] || d.en || d.fr || Object.values(d)[0] || '';
    const x = TYPE_HELP[type]; return x ? (lang === 'fr' ? x[1] : x[0]) : '';
  };

  let model = { repositories: [], selected: '', state: null, configs: [], flow: {} };
  let cli = null;
  const pending = [];
  let requestCounter = 0;
  const results = {};
  const errors = {};
  const V = {
    branchTab: 'list', branches: null, graph: null, compared: null, picks: new Set(), draft: '',
    ciTab: 'runs', releaseInfo: null, docsTab: 'docs', docs: null, pack: null, docVersion: '', doc: null, fill: {}, library: null, preview: null, pubDoc: '', audience: 'internal', pubLang: '', translations: null, tIndex: 0,
  };
  const dir = () => model.selected;
  const repoName = () => model.repositories?.find(r => r.id === model.selected)?.name || (model.selected || '').split(/[\\/]/).pop();
  const isBusy = type => pending.some(p => p.type === type && p.repo === dir());
  let screen = '';

  // ---- requests ----------------------------------------------------------------------------------------------------------
  function request(type, extra = {}, forScreen = screen) {
    const key = type + JSON.stringify(extra);
    const duplicate = pending.find(p => p.key === key && p.repo === dir());
    if (duplicate) return duplicate.id;
    const id = ++requestCounter;
    pending.push({ id, type, key, screen: forScreen, repo: dir() });
    errors[forScreen] = '';
    post(type, { ...extra, requestId: id, ...(type === 'select' || !dir() ? {} : { repoId: dir() }) });
    kit.render();
    return id;
  }
  const hostReq = (type, extra = {}) => post(type, { dir: dir(), ...extra });
  const action = (label, type, extra = {}, opts = {}) => btn(label, () => request(type, extra), { ...opts, busy: isBusy(type) });

  function receive(m) {
    switch (m?.type) {
      case 'state': {
        const changed = m.selected !== model.selected;
        model = m;
        if (changed) { V.branchesAsked = false; V.branches = V.graph = V.compared = V.releaseInfo = V.docs = V.doc = V.library = V.preview = V.translations = null; V.picks.clear(); V.draft = ''; for (const k of Object.keys(results)) delete results[k]; flows.reset(); kit.keep(); if (screen) enter(screen); }
        if (model.state) { const now = new Set(model.state.files.flatMap(f => [f.path, f.original].filter(Boolean))); V.picks = new Set([...V.picks].filter(p => now.has(p))); }
        flows.load(model);
        kit.render();
        return true;
      }
      case 'results': {
        const p = pending.find(p => p.id === m.requestId);
        if (!p || p.repo !== dir()) return true;
        if (m.section === 'runners') results.runnerOverview = m.runnerOverview;
        if (m.section === 'delivery') hostReq('release:info');
        if (m.section === 'releases' && p.type !== 'releases') {
          results.releaseAction = m.data;
          if (p.screen === 'releases') request('releases', {}, 'releases');
        } else {
          if (m.section === 'releases' && Array.isArray(m.data)) hostReq('release:info', { published: m.data.map(x => x.tagName).filter(Boolean) });
          results[m.section || p.type] = m.data;
        }
        results['@' + p.screen] = { type: p.type, data: m.data };
        flows.result(p.id, m.data); kit.render(); return true;
      }
      case 'error': {
        const p = pending.find(p => p.id === m.requestId);
        if (p && p.repo === dir()) { errors[p.screen] = m.message; flows.error(p.id, m.message); }
        toast(m.message, 'bad'); kit.render(); return true;
      }
      case 'idle': {
        const i = pending.findIndex(p => p.id === m.requestId);
        if (i !== -1) { const [p] = pending.splice(i, 1); flows.idle(p.id); if (p.repo === dir() && ['runnerAdmin','runnerMonitoring','runnerService'].includes(p.type)) request('runners', {}, 'ci'); }
        kit.render(); return true;
      }
      case 'configs': if (m.dir === model.selected) { model.configs = m.configs; kit.render(); } return true;
      case 'ghStatus': cli = m.info; kit.render(); return true;
      case 'flowSaved': flows.saved(m.flow); kit.render(); return true;
      case 'libraryRows': V.library = m; if (!V.pubDoc || !m.names.includes(V.pubDoc)) V.pubDoc = m.names.find(n => n.startsWith('documentation/')) || m.names[0] || ''; kit.render(); return true;
      case 'previewDoc': V.preview = m; kit.render(); return true;
      case 'translations': V.translations = m; kit.render(); return true;
      case 'vaultRows': return true;
      case 'branches': if (m.dir === dir()) { V.branches = m.data; V.graph = m.graph; kit.render(); } return true;
      case 'branch:compared': if (m.dir === dir()) { V.compared = m.data; kit.render(); } return true;
      case 'release:info': if (m.dir === dir()) { V.releaseInfo = m.data; kit.render(); } return true;
      case 'docs': if (m.dir === dir()) { V.docs = m; if (!V.docVersion || !m.data.versions.some(v => v.version === V.docVersion)) V.docVersion = m.data.versions.at(-1)?.version || ''; kit.render(); } return true;
      case 'doc:source': if (m.dir === dir() && V.doc && m.data.file === V.doc.file) { mountEditor(m.data); kit.render(); } return true;
      case 'doc:switched': if (m.dir === dir() && V.doc) { V.doc = { file: m.file, title: V.doc.title, zones: null }; V.editor = null; V.source = null; V.docVersion = m.file.split('/')[1]; hostReq('doc:list'); kit.render(); } return true;
      case 'doc:saved': if (m.dir === dir()) toast(m.changed ? T('Saved', 'Enregistré') : T('Nothing to save', 'Rien à enregistrer'), m.changed ? 'ok' : ''); return true;
      case 'doc:image': if (m.dir === dir()) V.editor?.insertImage(m); return true;
      case 'doc:fields': if (m.dir === dir()) { const same = V.doc && V.doc.file === m.data.file && V.doc.revision === m.data.revision; V.doc = m.data; if (!same) V.fill = {}; kit.render(); } return true;
      case 'doc:created': if (m.dir === dir()) { hostReq('doc:list'); hostReq('doc:fields', { file: m.file }); V.docsTab = 'docs'; } return true;
      case 'pack': V.pack = m; kit.render(); return true;
      case 'starterFiles': V.starterFiles = m; kit.render(); return true;
      case 'configsChanged': if (m.dir === model.selected) post('refresh'); return true;
      case 'repo:changed': if (m.dir === dir()) { request('refresh'); enter(screen); } return true;
      default: return false;
    }
  }

  /** What each screen loads when it opens. */
  function enter(id) {
    screen = id;
    enterAlways(id);
    if (!dir()) return;
    if (id === 'branches') hostReq('branch:list');
    if (id === 'prs') request('pullRequests', {}, id);
    if (id === 'issues') request('issues', {}, id);
    if (id === 'ci') request(V.ciTab === 'runners' ? 'runners' : V.ciTab === 'contract' ? 'inspectCI' : 'pipelines', {}, id);
    if (id === 'releases') { hostReq('release:info'); request('releases', {}, id); }
    if (id === 'docs') { hostReq('doc:list'); post('pack:status'); if (V.doc) hostReq('doc:fields', { file: V.doc.file }); }
    if (id === 'security') request('diagnostics', {}, id);
  }
  const enterAlways = id => { if (id === 'files') post('starter:files'); if (id === 'docs' && !model.selected) post('pack:status'); };

  const selected = () => model.selected;
  const repositories = () => model.repositories || [];
  function select(id) { request('select', { id }); }
  function openByName(name, target) {
    const r = repositories().find(x => x.name === name);
    if (r && r.id !== model.selected) select(r.id);
    kit.go(target);
  }

  // ---- shared pieces --------------------------------------------------------------------------------------------------
  const noRepo = () => panel({}, empty('source', T('Choose a repository', 'Choisissez un dépôt'), T('These screens work on one repository at a time: pick it above, or here.', 'Ces écrans travaillent sur un dépôt à la fois : choisissez-le en haut, ou ici.')),
    repositories().length ? rows(...repositories().slice(0, 30).map(r => row({ icon: 'source', title: r.name, onclick: () => select(r.id) }))) : h('div', { class: 'panel-b' }, note(T('No repository found in the open folders. Clone one from Repositories.', 'Aucun dépôt trouvé dans les dossiers ouverts. Clonez-en un depuis Dépôts.'))));
  const errorNote = id => errors[id] ? note(errors[id], 'bad') : null;
  /** Only when the forge itself is not reachable: GitHub CLI is one way to get a token among others, never a requirement. */
  function forgeNote() {
    const f = kit.S.fleet?.forge;
    if (!f || f.state === 'connected' || f.state === 'none') return null;
    const why = f.error || T('The forge is not reachable: add a token.', 'La forge n’est pas joignable : ajoutez un jeton.');
    if (f.kind !== 'github') return note(why, 'warn', btn(T('Connect', 'Se connecter'), () => post('forge:login'), { small: true }));
    return note(why, 'warn', btn(T('Connect', 'Se connecter'), () => post('forge:login'), { small: true }), cli?.state === 'missing' ? action(T('Install GitHub CLI', 'Installer GitHub CLI'), 'ghInstall', {}, { small: true }) : action(T('GitHub CLI sign-in', 'Connexion GitHub CLI'), 'ghLogin', {}, { small: true, kind: 'quiet' }));
  }
  const external = url => (/^https:\/\//i.test(url || '') ? h('a', { href: url, title: url }, ic('external')) : null);
  const tone = r => (r.conclusion === 'success' || r.ok === true ? 'ok' : r.conclusion === 'failure' || r.ok === false ? 'bad' : /progress|running/.test(r.status || '') ? 'run' : r.status === 'queued' || r.status === 'pending' ? 'off' : r.isDraft ? 'off' : /open/i.test(r.status || '') ? 'info' : '');
  const WORDS = { completed: ['completed', 'terminé'], success: ['passed', 'réussi'], failure: ['failed', 'échec'], in_progress: ['running', 'en cours'], queued: ['queued', 'en attente'], pending: ['pending', 'en attente'], cancelled: ['cancelled', 'annulé'], skipped: ['skipped', 'ignoré'], action_required: ['action required', 'action requise'], open: ['open', 'ouvert'], opened: ['open', 'ouvert'], closed: ['closed', 'fermé'], merged: ['merged', 'fusionnée'], online: ['online', 'en ligne'], offline: ['offline', 'hors ligne'], OPEN: ['open', 'ouvert'], CLOSED: ['closed', 'fermé'], MERGED: ['merged', 'fusionnée'] };
  const word = w => (WORDS[w] ? WORDS[w][lang === 'fr' ? 1 : 0] : w);
  function resultRows(data, { log } = {}) {
    if (!Array.isArray(data)) return null;
    if (!data.length) return h('p', { class: 'muted', style: 'padding:14px;margin:0' }, T('Nothing to show.', 'Rien à afficher.'));
    return rows(...data.map(r => {
      const title = r.displayTitle || r.title || r.name || r.tagName || r.file || '';
      const words = (r.conclusion ? [r.conclusion] : [r.status]).filter(Boolean).map(word).join(' · ');
      return row({
        title,
        sub: [r.number ? h('span', { class: 'mono' }, '#' + r.number) : null, words || typeof r.ok === 'boolean' ? state(words || (r.ok ? 'OK' : T('Needs attention', 'À regarder')), tone(r)) : null, r.tagName && r.tagName !== title ? h('span', { class: 'mono' }, r.tagName) : null, r.isDraft ? tag(T('draft', 'brouillon')) : null, r.detail ? h('span', { class: 'ellipsis' }, r.detail) : null, r.labels?.length ? h('span', null, r.labels.join(', ')) : null],
        actions: [log && r.databaseId && r.conclusion === 'failure' ? action(T('Failed step log', 'Journal de l’échec'), 'pipelineLog', { id: r.databaseId }, { small: true }) : null, external(r.url)],
      });
    }));
  }
  const lastResults = id => results['@' + id];
  const outputPanel = (id, title = T('Result', 'Résultat')) => { const r = lastResults(id); return r ? panel({ title, sub: r.type }, resultRows(r.data, { log: id === 'ci' }) || h('pre', { class: 'out' }, JSON.stringify(r.data, null, 2))) : null; };
  const actionRows = list => rows(...list.filter(Boolean).map(([icon, title, sub, type, extra]) => row({ icon, title, sub: [h('span', null, sub)], actions: [btn(isBusy(type) ? '' : T('Run', 'Lancer'), () => request(type, extra || {}), { small: true, busy: isBusy(type) })] })));

  // ---- changes ----------------------------------------------------------------------------------------------------------
  /** A pull request: the branch it comes from and the one it goes into, both chosen. */
  async function openReview() {
    const b = V.branches;
    if (!b) hostReq('branch:list');
    const published = [...new Set([...(b?.local || []).filter(x => x.upstream && !x.gone).map(x => x.name), ...(b?.remote || []).filter(x => x.remote === 'origin').map(x => x.name)])];
    const def = b?.default || 'main';
    const cur = model.state?.branch;
    const r = await ask({ title: T('Open a pull request', 'Ouvrir une pull request'), confirm: T('Open', 'Ouvrir'), fields: [
      { id: 'head', label: T('From (source)', 'Depuis (source)'), type: 'select', value: published.includes(cur) ? cur : published.find(x => x !== def) || '', options: published.length ? published : [cur || ''] },
      { id: 'base', label: T('Into (destination)', 'Vers (destination)'), type: 'select', value: def, options: [...new Set([def, ...published])] },
    ] });
    if (r && r.head !== r.base) request('review', { head: r.head, base: r.base });
    else if (r) kit.toast(T('Choose two different branches.', 'Choisissez deux branches différentes.'), 'warn');
  }
  function sourceScreen() {
    const s = model.state;
    if (!s) return panel({}, empty('source', T('Reading the repository…', 'Lecture du dépôt…'), model.error || ''));
    if (!V.branches && !V.branchesAsked) { V.branchesAsked = true; hostReq('branch:list'); }
    const me = V.branches?.local?.find(x => x.current);
    const def = V.branches?.default || 'main';
    const onDefault = s.branch === def || ['main', 'master'].includes(s.branch);
    const sentence = s.conflict ? T('A git operation needs attention', 'Une opération git demande votre attention') : s.ahead && s.behind ? T('Diverged from its published branch: review before syncing', 'Divergente de sa branche publiée : à revoir avant de synchroniser') : s.behind ? T('Behind its published branch', 'En retard sur sa branche publiée') : s.ahead ? s.ahead + T(' commit(s) to publish', ' commit(s) à publier') : s.files.length ? s.files.length + T(' local change(s)', ' modification(s) locale(s)') : T('Up to date', 'À jour');
    const head = panel({},
      h('div', { class: 'branch-head' },
        ic('branch'),
        h('div', { class: 'grow' }, h('div', { class: 'name' }, s.branch || T('detached', 'détachée')), h('div', { class: 'r-sub' }, state(sentence, s.conflict ? 'bad' : s.behind ? 'warn' : s.files.length || s.ahead ? 'info' : 'ok'))),
        action(T('Synchronize', 'Synchroniser'), 'sync', {}, { icon: 'sync' }),
        action(T('Publish', 'Publier'), 'publish', {}, { icon: 'upload' }),
        btn(T('Pull request', 'Pull request'), openReview, { icon: 'pr' }),
        btn(T('Branches', 'Branches'), () => kit.go('branches'), { icon: 'branch', kind: 'quiet' }),
        // forced, both ways: each asks first, with what goes away (and the branch typed again for origin)
        menuBtn([
          [T('Fetch', 'Fetch'), 'download', () => hostReq('branch:fetch')],
          'sep',
          [T('Overwrite the local with origin', 'Écraser le local par origin'), 'download', () => request('overwriteLocal'), 'danger', !s.upstream, '', T('The local branch becomes origin’s; local commits and changes kept aside first', 'La branche locale devient celle d’origin ; commits et modifications locaux mis de côté d’abord')],
          [T('Overwrite origin with the local', 'Écraser origin par le local'), 'upload', () => request('overwriteRemote'), 'danger', s.branch === def, '', s.branch === def ? T('Never on the default branch', 'Jamais sur la branche par défaut') : T('origin gets the local branch (force-with-lease); its replaced tip kept locally', 'origin reçoit la branche locale (force-with-lease) ; sa pointe remplacée gardée localement')],
        ], { title: T('More: fetch, forced operations', 'Plus : fetch, opérations forcées') }),
        s.conflict ? action(T('Resolve in Source Control', 'Résoudre dans le contrôle de code source'), 'openScm', {}, { icon: 'warn', kind: 'primary' }) : null),
      // the published branch is gone: merged on the forge most of the time
      me?.gone ? h('div', { class: 'panel-f' }, note(T('The published branch was deleted on the forge (merged?). Go back to ', 'La branche publiée a été supprimée sur la forge (fusionnée ?). Revenir sur ') + def + T(' and mark this branch to delete.', ' et marquer cette branche à supprimer.'), 'warn', btn(T('Back to ', 'Revenir sur ') + def, () => request('afterMerge'), { small: true, kind: 'primary', icon: 'branch' }))) : null);
    const files = s.files;
    const isStaged = f => f.code[0] !== '.' && f.code !== '??';
    const staged = files.filter(isStaged);
    const all = files.length && files.every(f => V.picks.has(f.path));
    const toggleAll = () => { if (all) V.picks.clear(); else for (const f of files) [f.path, f.original].filter(Boolean).forEach(p => V.picks.add(p)); kit.render(); };
    const code = f => { const c = (f.code || '').replace(/\./g, '').trim(); return c === '??' ? 'N' : (c[0] || '·'); };
    const list = files.length ? h('div', { class: 'rows files' }, ...files.map(f => h('label', { class: 'r click' },
      h('input', { type: 'checkbox', checked: V.picks.has(f.path), onchange: e => { for (const p of [f.path, f.original].filter(Boolean)) e.target.checked ? V.picks.add(p) : V.picks.delete(p); kit.render(); } }),
      h('span', { class: 'file-code ' + code(f), title: f.code }, code(f)),
      h('span', { class: 'mono ellipsis grow' }, f.original ? f.original + ' → ' + f.path : f.path),
      isStaged(f) ? h('span', { class: 'state ok small', title: T('Saved in the index: in the next commit', 'Sauvegardé dans l’index : dans le prochain commit') }, T('saved', 'sauvegardé')) : null,
      isStaged(f) ? btn('', () => request('unstage', { paths: [f.path] }), { icon: 'minus', kind: 'quiet', small: true, title: T('Take out of the save', 'Retirer de la sauvegarde') }) : null,
      btn('', () => request('diff', { file: f.path }), { icon: 'eye', kind: 'quiet', small: true, title: T('Diff', 'Différences') })))) : h('p', { class: 'muted', style: 'padding:14px;margin:0' }, T('No local change.', 'Aucune modification locale.'));
    // the commit: a type from corral.work.json (feat, fix…), an optional scope, the message; on the default branch, the work branch to create
    const work = V.starterFiles?.rows?.find(c => c.kind === 'work')?.data || model.configs?.find(c => c.kind === 'work')?.data;
    const declared = work?.types?.length ? work.types : ['feat', 'fix', 'chore', 'docs', 'refactor', 'test', 'ci'];
    const types = declared.includes('hotfix') ? declared : [...declared, 'hotfix'];
    V.commitType ||= types[0]; V.commitScope ??= '';
    const hot = V.commitType === 'hotfix'; // straight to the default branch
    const subject = () => (V.commitType ? V.commitType + (V.commitScope.trim() ? '(' + V.commitScope.trim() + ')' : '') + ': ' : '') + V.draft.trim();
    const slug = x => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    const autoBranch = () => (V.commitType || 'feat') + '/' + (slug(V.draft.split('\n')[0]) || 'work');
    const typeSel = h('select', { class: 'input commit-type', 'aria-label': T('Type', 'Type'), title: typeHelp(work, V.commitType), onchange: e => { V.commitType = e.target.value; kit.render(); } }, ...types.map(x => h('option', { value: x, selected: x === V.commitType, title: typeHelp(work, x) }, x)));
    const scope = h('input', { class: 'input mono commit-scope', placeholder: T('scope', 'portée'), id: 'commit-scope', value: V.commitScope, oninput: e => { V.commitScope = e.target.value; kit.renderKeepFocus(); } });
    const msg = h('textarea', { class: 'input', rows: 2, id: 'commit-msg', placeholder: T('What this change does', 'Ce que fait cette modification'), oninput: e => { const was = !!V.draft.trim(); V.draft = e.target.value; if (was !== !!V.draft.trim() || onDefault) kit.renderKeepFocus(); } });
    msg.value = V.draft;
    const branchIn = onDefault ? h('input', { class: 'input mono', id: 'work-branch', placeholder: autoBranch(), value: V.workBranch || '', oninput: e => { V.workBranch = e.target.value; V.branchTouched = !!e.target.value; } }) : null;
    const picked = files.filter(f => V.picks.has(f.path)).length;
    const paths = () => [...V.picks];
    const canCommit = (picked || staged.length) && V.draft.trim();
    const branchArg = () => (onDefault ? (V.workBranch || '').trim() || autoBranch() : '');
    const commitBox = panel({ title: T('Save and commit', 'Sauvegarder et commiter'), sub: staged.length ? staged.length + T(' saved, ', ' sauvegardé(s), ') + picked + T(' picked', ' coché(s)') : picked ? picked + T(' picked', ' coché(s)') : '' },
      h('div', { class: 'panel-b stack sm' },
        h('div', { class: 'commit-line' }, typeSel, scope, h('span', { class: 'faint mono small' }, ':'), typeHelp(work, V.commitType) ? h('span', { class: 'small muted grow type-help' }, typeHelp(work, V.commitType)) : null),
        msg,
        hot ? note(T('Straight to ', 'Directement sur ') + def + T(': one commit on the tip of origin, no pull request.', ' : un commit sur la pointe d’origin, sans pull request.') + (onDefault ? '' : T(' Then back on ', ' Puis retour sur ') + s.branch + '.'), 'warn')
        : onDefault ? field(T('Work branch to create (you are on ', 'Branche de travail à créer (vous êtes sur ') + s.branch + ')', branchIn, T('Commits never go to the default branch: this branch is created first.', 'Les commits ne vont jamais sur la branche par défaut : cette branche est créée d’abord.')) : null,
        h('div', { class: 'row' },
          btn(T('Save', 'Sauvegarder'), () => request('stage', { paths: picked ? paths() : [] }), { icon: 'download', disabled: !files.length, busy: isBusy('stage'), title: T('git add: keeps the work in the index (the picked files, or all), nothing is committed', 'git add : garde le travail dans l’index (les fichiers cochés, ou tous), rien n’est commité') }),
          hot ? null : btn(T('Commit', 'Commiter'), () => request('save', { message: subject(), paths: paths(), branch: branchArg() }), { icon: 'check', disabled: !canCommit, busy: isBusy('save') }),
          h('span', { class: 'grow' }),
          hot ? btn(T('Push to ', 'Pousser sur ') + def, () => request('hotfix', { message: subject(), paths: paths() }), { icon: 'upload', kind: 'danger', disabled: !canCommit, busy: isBusy('hotfix'), title: T('Commit the picked files on ', 'Commiter les fichiers cochés sur ') + def + T(' and push, without a pull request', ' et pousser, sans pull request') })
          : btn(T('Commit and publish', 'Commiter et publier'), () => request('quickPush', { message: subject(), paths: paths(), branch: branchArg() }), { icon: 'upload', kind: 'primary', disabled: !(canCommit || (s.ahead && !onDefault)), busy: isBusy('quickPush'), title: T('Quick push: save, commit and publish the branch in one go', 'Envoi rapide : sauvegarde, commit et publication de la branche en une fois') })),
        V.draft.trim() ? h('div', { class: 'small faint mono ellipsis' }, subject() + (hot ? '  →  ' + def : onDefault ? '  →  ' + branchArg() : '')) : null));
    return h('div', { class: 'stack' }, errorNote('source'), head,
      files.length || s.ahead ? commitBox : null,
      panel({ title: T('Changes', 'Modifications'), sub: files.length ? picked + ' / ' + files.length + ' ' + T('picked', 'cochées') : '', actions: files.length ? [h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: all, onchange: toggleAll }), h('span', null, T('All', 'Tout'))), staged.length ? btn(T('Take all out of the save', 'Tout retirer de la sauvegarde'), () => request('unstage', { paths: [] }), { small: true, kind: 'quiet' }) : null] : [] },
        list));
  }

  // ---- branches ---------------------------------------------------------------------------------------------------------
  async function newBranch(base) {
    const work = V.starterFiles?.rows?.find(c => c.kind === 'work')?.data || model.configs?.find(c => c.kind === 'work')?.data;
    const b = V.branches;
    const r = await ask({
      title: T('New branch', 'Nouvelle branche'), confirm: T('Create and switch', 'Créer et activer'),
      fields: [
        ...(work?.types?.length ? [{ id: 'type', label: T('Type (corral.work.json)', 'Type (corral.work.json)'), type: 'select', value: work.types[0], options: work.types.map(x => ({ value: x, label: x + (typeHelp(work, x) ? ' · ' + typeHelp(work, x) : '') })) }] : []),
        { id: 'name', label: T('Name', 'Nom'), placeholder: work?.types?.length ? 'search-filters' : 'feat/search-filters', mono: true, required: true, pattern: /^[\w./-]+$/, patternHint: T('Letters, digits, / . - _', 'Lettres, chiffres, / . - _') },
        { id: 'base', label: T('From', 'Depuis'), type: 'select', value: base || b?.default || '', options: [...new Set([base, b?.default, ...(b?.local || []).map(x => x.name)].filter(Boolean))] },
      ],
    });
    if (!r) return;
    const name = r.type && !r.name.startsWith(r.type + '/') ? r.type + '/' + r.name : r.name;
    hostReq('branch:create', { name, base: r.base });
  }

  function branchList() {
    const b = V.branches;
    if (!b) return panel({}, empty('branch', T('Reading the branches…', 'Lecture des branches…'), ''));
    const local = b.local.map(x => {
      const upstream = x.gone ? state(T('published branch deleted', 'branche publiée supprimée'), 'warn') : x.upstream ? state(x.ahead || x.behind ? [x.ahead ? '↑' + x.ahead : '', x.behind ? '↓' + x.behind : ''].filter(Boolean).join(' ') + ' ' + x.upstream : T('in step with ', 'à jour avec ') + x.upstream, x.behind ? 'warn' : x.ahead ? 'info' : 'ok') : state(T('not published', 'non publiée'), 'off');
      const vsDefault = !x.isDefault && (x.aheadDefault !== undefined) ? h('span', { class: 'num', title: T('Against ', 'Par rapport à ') + b.default }, (x.aheadDefault ? '+' + x.aheadDefault : '0') + ' / ' + (x.behindDefault ? '−' + x.behindDefault : '0') + ' ' + b.default) : null;
      return row({
        icon: x.current ? h('span', { class: 'state info', title: T('current branch', 'branche courante') }) : 'branch', cls: x.current ? 'sel' : '', title: x.name, mono: true,
        sub: [x.isDefault ? tag(T('default', 'par défaut'), 'accent') : null, x.toDelete ? state(T('to delete (merged on the forge)', 'à supprimer (fusionnée sur la forge)'), 'warn') : x.merged ? tag(T('merged', 'fusionnée')) : null, upstream, vsDefault, h('span', { class: 'ellipsis', title: x.last.subject }, x.last.subject), h('span', { class: 'nowrap' }, ago(x.last.date))],
        actions: [
          !x.current ? btn(T('Switch', 'Activer'), () => hostReq('branch:switch', { name: x.name }), { small: true }) : null,
          !x.upstream && !x.gone ? btn(T('Publish', 'Publier'), () => hostReq('branch:publish', { name: x.name }), { small: true, icon: 'upload' }) : null,
          menuBtn([
            !x.isDefault && [T('Compare with ', 'Comparer avec ') + b.default, 'eye', () => hostReq('branch:compare', { name: x.name, base: b.default })],
            [T('New branch from here', 'Nouvelle branche depuis ici'), 'plus', () => newBranch(x.name)],
            x.upstream && [T('Open a pull request', 'Ouvrir une pull request'), 'pr', () => openReview()],
            x.current && x.upstream && [T('Synchronize', 'Synchroniser'), 'sync', () => request('sync')],
            'sep',
            [T('Rename', 'Renommer'), 'edit', () => hostReq('branch:rename', { name: x.name })],
            x.upstream && !x.gone && !x.isDefault && [T('Delete on the forge', 'Supprimer sur la forge'), 'trash', () => hostReq('branch:deleteRemote', { name: x.name }), 'danger'],
            !x.current && !x.isDefault && [T('Delete', 'Supprimer'), 'trash', () => hostReq('branch:delete', { name: x.name, force: !!x.toDelete }), 'danger'],
          ]),
        ],
      });
    });
    const remote = b.remote.filter(r => r.name !== 'HEAD');
    const merged = b.local.filter(x => x.merged && !x.current && !x.isDefault).length;
    const cmp = V.compared;
    return h('div', { class: 'stack' },
      panel({ title: T('Local branches', 'Branches locales'), sub: b.local.length + (merged ? ' · ' + merged + ' ' + T('merged', 'fusionnées') : ''), actions: [b.local.length > 1 || b.remote.some(r => r.name !== b.default) || b.local.some(x => x.toDelete) ? btn(T('Clean up the branches', 'Nettoyer les branches'), () => hostReq('branch:prune'), { small: true, icon: 'trash', title: T('Merged branches, local and on the forge: only the default one stays', 'Branches fusionnées, locales et sur la forge : seule la branche par défaut reste') }) : null] }, rows(...local)),
      cmp ? panel({ title: T('Compare ', 'Comparer ') + cmp.name + ' · ' + cmp.base, actions: [btn('', () => { V.compared = null; kit.render(); }, { icon: 'x', kind: 'quiet', small: true, title: T('Close', 'Fermer') })] },
        h('div', { class: 'cols even', style: 'padding:14px' },
          h('div', { class: 'stack sm' }, h('h4', { class: 'section-title' }, cmp.ahead.length + ' ' + T('commit(s) only on ', 'commit(s) seulement sur ') + cmp.name), ...cmp.ahead.slice(0, 30).map(c => h('div', { class: 'r-sub' }, h('code', null, c.sha), h('span', { class: 'ellipsis' }, c.subject)))),
          h('div', { class: 'stack sm' }, h('h4', { class: 'section-title' }, cmp.behind.length + ' ' + T('commit(s) only on ', 'commit(s) seulement sur ') + cmp.base), ...cmp.behind.slice(0, 30).map(c => h('div', { class: 'r-sub' }, h('code', null, c.sha), h('span', { class: 'ellipsis' }, c.subject))))),
        cmp.files.length ? h('div', { class: 'panel-f' }, h('span', { class: 'muted small' }, cmp.files.length + T(' file(s): ', ' fichier(s) : ')), ...cmp.files.slice(0, 12).map(f => tag(f.file + ' +' + f.add + ' −' + f.del)), cmp.files.length > 12 ? h('span', { class: 'muted small' }, '…') : null) : null) : null,
      remote.length ? panel({ title: T('Only on the forge', 'Seulement sur la forge'), sub: remote.length }, rows(...remote.map(r => row({ icon: 'globe', title: r.ref, mono: true, sub: [r.merged ? tag(T('merged', 'fusionnée')) : null, h('span', { class: 'ellipsis' }, r.last.subject), h('span', { class: 'nowrap' }, ago(r.last.date))], actions: [btn(T('Check out', 'Récupérer'), () => hostReq('branch:switch', { name: r.name, remoteOnly: true }), { small: true }), menuBtn([[T('Delete on the forge', 'Supprimer sur la forge'), 'trash', () => hostReq('branch:deleteRemote', { name: r.name, remote: r.remote }), 'danger']])] })))) : null);
  }

  const LANE = 14, ROW = 28;
  function graphView() {
    const g = V.graph;
    if (!g) return panel({}, empty('branch', T('Reading the history…', 'Lecture de l’historique…'), ''));
    if (!g.rows.length) return panel({}, empty('branch', T('No commit yet.', 'Aucun commit pour l’instant.'), ''));
    const palette = ['var(--accent)', 'var(--ok)', 'var(--warn)', 'color-mix(in srgb, var(--bad) 80%, var(--fg))', 'var(--muted)', 'color-mix(in srgb, var(--accent) 55%, var(--ok))'];
    const color = lane => palette[lane % palette.length];
    const width = Math.max(1, g.width) * LANE + 10;
    const x = lane => 8 + lane * LANE;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'graph-svg');
    svg.setAttribute('width', width);
    svg.setAttribute('height', g.rows.length * ROW);
    const ns = svg.namespaceURI;
    g.rows.forEach((r, i) => {
      for (const e of r.edges) {
        const y1 = i * ROW + ROW / 2, y2 = Math.min(e.toRow, g.rows.length) * ROW + ROW / 2;
        const p = document.createElementNS(ns, 'path');
        const x1 = x(r.lane), xe = x(e.lane), x2 = x(e.toLane ?? e.lane);
        let d = 'M' + x1 + ' ' + y1;
        if (xe !== x1) d += ' C' + x1 + ' ' + (y1 + ROW * 0.6) + ' ' + xe + ' ' + (y1 + ROW * 0.4) + ' ' + xe + ' ' + (y1 + ROW);
        const yBeforeEnd = y2 - ROW;
        if (yBeforeEnd > y1 + ROW) d += ' L' + xe + ' ' + yBeforeEnd;
        if (x2 !== xe) d += ' C' + xe + ' ' + (yBeforeEnd + ROW * 0.6) + ' ' + x2 + ' ' + (yBeforeEnd + ROW * 0.4) + ' ' + x2 + ' ' + y2;
        else d += ' L' + x2 + ' ' + y2;
        p.setAttribute('d', d);
        p.setAttribute('stroke', color(e.lane === r.lane ? r.lane : e.lane));
        svg.append(p);
      }
    });
    g.rows.forEach((r, i) => {
      const c = document.createElementNS(ns, 'circle');
      c.setAttribute('cx', x(r.lane)); c.setAttribute('cy', i * ROW + ROW / 2); c.setAttribute('r', r.parents.length > 1 ? 3.2 : 4);
      c.setAttribute('fill', r.parents.length > 1 ? 'var(--bg)' : color(r.lane)); c.setAttribute('stroke', color(r.lane));
      svg.append(c);
    });
    // plugins (branch-ops) act on the canvas: the menu of a commit, the menu of a branch, a branch dropped on another one
    const repoNow = repoName();
    const local = new Set((V.branches?.local || []).map(b => b.name));
    const branchOf = name => (local.has(name) ? name : null);
    const canAct = kit.slotActions('branches.commit', {}).length || kit.slotActions('branches.ref', {}).length;
    const refs = r => r.refs.filter(x => x && x !== 'HEAD').map(x => {
      const isTag = x.startsWith('tag: ');
      const name = x.replace(/^tag: /, '').replace('HEAD → ', '');
      const branch = !isTag && branchOf(name);
      const chip = h('span', { class: 'ref' + (x.startsWith('HEAD → ') ? ' head' : '') + (isTag ? ' tagref' : '') + (branch && canAct ? ' actable' : ''), draggable: branch ? 'true' : undefined, title: branch && canAct ? T('Click: operations · drag onto another branch: merge', 'Clic : opérations · glisser sur une autre branche : fusionner') : undefined,
        onclick: branch ? e => { e.stopPropagation(); kit.slotRun('branches.ref', { repo: repoNow, ref: branch }, e.currentTarget); } : undefined,
        ondragstart: branch ? e => { e.dataTransfer.setData('text/x-corral-branch', branch); e.dataTransfer.effectAllowed = 'move'; } : undefined,
        ondragover: branch ? e => { if ([...e.dataTransfer.types].includes('text/x-corral-branch')) { e.preventDefault(); e.currentTarget.classList.add('drop'); } } : undefined,
        ondragleave: branch ? e => e.currentTarget.classList.remove('drop') : undefined,
        ondrop: branch ? e => { e.preventDefault(); e.currentTarget.classList.remove('drop'); const source = e.dataTransfer.getData('text/x-corral-branch'); if (source && source !== branch && !kit.slotRun('branches.drop', { repo: repoNow, source, target: branch }, e.currentTarget)) kit.toast(T('Enable the plugin Branch operations to merge by dragging.', 'Activez le plugin Opérations sur les branches pour fusionner en glissant.'), 'info'); } : undefined }, name);
      return chip;
    });
    const list = h('div', { style: 'flex:1;min-width:0' }, ...g.rows.map(r => {
      const ref = r.refs.map(x => x.replace(/^tag: /, '').replace('HEAD → ', '')).find(branchOf) || '';
      return h('div', { class: 'graph-row', title: r.sha, oncontextmenu: canAct ? e => { e.preventDefault(); kit.slotRun('branches.commit', { repo: repoNow, sha: r.sha, ref }, e.currentTarget); } : undefined },
        h('code', { class: 'faint' }, r.short), ...refs(r), h('span', { class: 'subject' }, r.subject), h('span', { class: 'meta' }, r.author + ' · ' + ago(r.date)),
        canAct ? btn('', e => kit.slotRun('branches.commit', { repo: repoNow, sha: r.sha, ref }, e.currentTarget), { icon: 'dots', kind: 'quiet', small: true, title: T('Operations on this commit', 'Opérations sur ce commit') }) : null);
    }));
    return panel({ title: T('History of every branch', 'Historique de toutes les branches'), sub: g.rows.length + ' commits' + (canAct ? T(' · right click or ⋯ on a commit, click or drag a branch', ' · clic droit ou ⋯ sur un commit, clic ou glisser sur une branche') : ''), actions: canAct ? [kit.pluginBadge((kit.slotActions('branches.commit', {})[0] || kit.slotActions('branches.ref', {})[0]).title)] : [] }, h('div', { class: 'graph', style: 'display:flex;gap:4px;padding:0 0 0 6px' }, h('div', null, svg), list));
  }

  function branchesScreen() {
    const b = V.branches;
    return h('div', { class: 'stack' }, errorNote('branches'),
      h('div', { class: 'toolbar' },
        tabs([{ id: 'list', label: T('Branches', 'Branches'), count: b ? b.local.length : undefined }, { id: 'graph', label: T('Graph', 'Graphe') }], V.branchTab, id => { V.branchTab = id; kit.render(); }),
        h('span', { class: 'grow' }),
        btn(T('New branch', 'Nouvelle branche'), () => newBranch(), { icon: 'plus', kind: 'primary' }),
        btn(T('Fetch', 'Fetch'), () => hostReq('branch:fetch'), { icon: 'download' }),
        btn('', () => hostReq('branch:list'), { icon: 'refresh', kind: 'quiet', title: T('Refresh', 'Actualiser') })),
      V.branchTab === 'graph' ? graphView() : branchList());
  }

  // ---- pull requests, issues ---------------------------------------------------------------------------------------------
  const prsScreen = () => h('div', { class: 'stack' }, forgeNote(), errorNote('prs'),
    h('div', { class: 'toolbar' }, btn(T('Open a pull request', 'Ouvrir une pull request'), openReview, { icon: 'pr', kind: 'primary' }), h('span', { class: 'grow' }), btn(T('Tidy update bots', 'Ranger les bots'), () => hostReq('bots:tidy'), { icon: 'branch', title: T('Superseded or long-failing Dependabot and Renovate pull requests closed, leftover branches deleted', 'PR Dependabot et Renovate remplacées ou en échec depuis longtemps fermées, branches restantes supprimées') }), action('', 'pullRequests', {}, { icon: 'refresh', kind: 'quiet', title: T('Refresh', 'Actualiser') })),
    panel({ title: T('Open pull requests', 'Pull requests ouvertes'), sub: results.pullRequests ? String(results.pullRequests.length) : '' }, resultRows(results.pullRequests) || empty('pr', isBusy('pullRequests') ? T('Loading…', 'Chargement…') : T('Not loaded yet', 'Pas encore chargées'), '')));
  const issuesScreen = () => h('div', { class: 'stack' }, forgeNote(), errorNote('issues'),
    h('div', { class: 'toolbar' }, action(T('New issue', 'Nouveau ticket'), 'createIssue', {}, { icon: 'plus', kind: 'primary' }), h('span', { class: 'grow' }), action('', 'issues', {}, { icon: 'refresh', kind: 'quiet', title: T('Refresh', 'Actualiser') })),
    panel({ title: T('Open issues', 'Tickets ouverts'), sub: results.issues ? String(results.issues.length) : '' }, resultRows(results.issues) || empty('issue', isBusy('issues') ? T('Loading…', 'Chargement…') : T('Not loaded yet', 'Pas encore chargés'), '')));

  // ---- pipelines --------------------------------------------------------------------------------------------------------
  function ciScreen() {
    const tabsRow = tabs([{ id: 'runs', label: T('Runs', 'Exécutions') }, { id: 'runners', label: 'Runners' }, { id: 'contract', label: T('Contract and pipeline', 'Contrat et pipeline') }, { id: 'tools', label: T('Tools', 'Outils') }], V.ciTab, id => { V.ciTab = id; enter('ci'); kit.render(); });
    let body;
    if (V.ciTab === 'runs') {
      const runs = results.pipelines;
      const counts = runs ? { ok: runs.filter(r => r.conclusion === 'success').length, bad: runs.filter(r => r.conclusion === 'failure').length, run: runs.filter(r => !r.conclusion).length } : null;
      body = h('div', { class: 'stack' }, h('div', { class: 'toolbar' }, action(T('Run a workflow', 'Lancer un workflow'), 'dispatch', {}, { icon: 'play', kind: 'primary' }), ...kit.slotButtons('repo.ci', { repo: repoName() }, { placement: 'runs', small: false }), counts ? h('span', { class: 'row' }, state(counts.ok + ' ' + T('passed', 'réussies'), 'ok'), state(counts.bad + ' ' + T('failed', 'en échec'), counts.bad ? 'bad' : ''), state(counts.run + ' ' + T('running', 'en cours'), counts.run ? 'run' : '')) : null, h('span', { class: 'grow' }), action('', 'pipelines', {}, { icon: 'refresh', kind: 'quiet', title: T('Refresh', 'Actualiser') })),
        panel({ title: T('Recent runs', 'Exécutions récentes') }, resultRows(runs, { log: true }) || empty('ci', isBusy('pipelines') ? T('Loading…', 'Chargement…') : T('Not loaded yet', 'Pas encore chargées'), '')));
    } else if (V.ciTab === 'runners') {
      const plug = kit.slotButtons('repo.runners', { repo: repoName() }, { small: false });
      const overview = results.runnerOverview, list = results.runners;
      const online = list?.filter(r => r.status === 'online' && !r.paused).length || 0;
      const routing = overview?.routing;
      const monitor = overview?.monitoring;
      const routingText = routing?.error ? T('Unavailable', 'Indisponible') : routing?.value ? routing.value : overview ? T('Workflow default', 'Défaut du workflow') : '—';
      body = h('div', { class: 'stack' },
        panel({ title: T('How execution works', 'Comment fonctionne l’exécution') },
          h('div', { class: 'ops-chain' },
            ...[[T('CI contract', 'Contrat CI'), 'ci/ci.yml', T('Defines the checks and build steps.', 'Définit les contrôles et les étapes de build.')],
              [T('Pipeline', 'Pipeline'), T('Generated workflow', 'Workflow généré'), T('Orders and triggers jobs on the forge.', 'Ordonne et déclenche les tâches sur la forge.')],
              [T('Runner', 'Runner'), T('Execution machine', 'Machine d’exécution'), T('Actually executes each job.', 'Exécute effectivement chaque tâche.')],
              [T('Run', 'Exécution'), T('Results and logs', 'Résultats et journaux'), T('One execution of the workflow.', 'Une exécution du workflow.')]].map(([title,sub,desc]) =>
                h('div', { class:'ops-step' }, h('strong',null,title), h('code',null,sub), h('span',{class:'muted small'},desc)))),
          h('div',{class:'panel-b muted small'},T('Hosted runners are supplied by the forge; self-hosted runners are registered machines you manage. The CI runners plugin manages local runner installation and processes; the forge list shows registered runners, which may be on other computers.', 'Les runners hébergés sont fournis par la forge ; les runners auto-hébergés sont des machines que vous administrez. Le plugin CI runners gère les installations et processus locaux ; la liste de la forge montre les runners enregistrés, éventuellement sur d’autres machines.'))),
        h('div',{class:'ops-metrics'},
          panel({},h('div',{class:'panel-b stack xs'},h('span',{class:'muted small'},T('Registered runners', 'Runners enregistrés')),h('strong',{class:'ops-value'},list && !overview?.errors?.length ? String(list.length) : list ? '≥ '+list.length : '—'),h('span',{class:'muted small'},list ? online+' '+T('online','en ligne') : T('Not checked','Non vérifié')))),
          panel({},h('div',{class:'panel-b stack xs'},h('span',{class:'muted small'},T('Job routing','Affectation des tâches')),h('strong',{class:'ops-value'},routingText),h('span',{class:'muted small'},T('Only workflows using this setting', 'Seulement les workflows utilisant ce réglage')))),
          panel({},h('div',{class:'panel-b stack xs'},h('span',{class:'muted small'},T('Availability monitoring','Surveillance')),h('strong',{class:'ops-value'},!overview?'—':monitor?.stopped?T('Stopped','Arrêtée'):monitor?T('Enabled','Activée'):T('Disabled','Désactivée')),h('span',{class:'muted small'},monitor?.lastError || monitor?.stopped || T('Optional fallback while workspace is open','Bascule facultative si l’espace est ouvert'))))),
        overview?.errors?.length ? note(T('Runner inventory incomplete: ','Inventaire des runners incomplet : ')+overview.errors.join(' · '),'warn') : null,
        routing?.error ? note(routing.error,'warn') : null,
        panel({ title: T('Registered machines on the forge','Machines enregistrées sur la forge'), sub:overview?.provider, actions:[action(T('Refresh','Actualiser'),'runners',{}, {icon:'refresh',small:true}),action(T('Manage runners','Gérer les runners'),'runnerAdmin',{}, {icon:'tools',small:true})] },
          Array.isArray(list) ? (list.length ? rows(...list.map(r=>row({icon:'server',title:r.name,sub:[state(r.paused?T('paused','en pause'):word(r.status),r.status==='online'?'ok':'warn'),r.detail,...(r.labels||[]).map(l=>tag(l))]}))) : empty('server',overview?.errors?.length?T('No runners could be confirmed','Aucun runner confirmé'):T('No registered self-hosted runner','Aucun runner auto-hébergé enregistré'),T('Hosted jobs can still run. Register a machine if you want to execute jobs yourself.','Les tâches hébergées peuvent toujours fonctionner. Enregistrez une machine pour exécuter vous-même les tâches.'))) : empty('server',isBusy('runners')?T('Loading…','Chargement…'):T('Inventory not available','Inventaire indisponible'),T('Refresh to query the forge.','Actualisez pour interroger la forge.'))),
        h('div',{class:'cols'},
          panel({title:T('Local execution','Exécution locale'),actions:[action(T('Service controls','Contrôle du service'),'runnerService',{}, {icon:'server',small:true,disabled:!!overview && overview.platform!=='linux'})]},h('div',{class:'panel-b stack sm'},h('p',{class:'muted small'},T('Control a configured systemd service on Linux, or use the local CI runners plugin on this machine. A running service is not necessarily registered to this repository.','Contrôlez un service systemd configuré sous Linux, ou utilisez le plugin CI runners sur cette machine. Un service actif n’est pas nécessairement enregistré pour ce dépôt.')),overview?.services?.length?resultRows(overview.services):null,h('div',{class:'toolbar'},...plug))),
          panel({title:T('Monitoring and fallback','Surveillance et bascule'),actions:[action(T('Configure','Configurer'),'runnerMonitoring',{}, {icon:'eye',small:true})]},h('div',{class:'panel-b muted small'},T('Can temporarily switch compatible jobs to hosted runners when the self-hosted machines are offline, then restore routing when they return. It does not install or start runners.','Peut basculer les tâches compatibles vers les runners hébergés lorsque les machines auto-hébergées sont indisponibles, puis restaurer le routage. N’installe ni ne démarre les runners.')))),
        lastResults('ci') && !['runners','pipelines','inspectCI'].includes(lastResults('ci').type) ? outputPanel('ci') : null);
    } else if (V.ciTab === 'contract') {
      body = h('div', { class: 'stack' }, h('div', { class: 'toolbar' }, action(T('Check the contract', 'Vérifier le contrat'), 'inspectCI', {}, { icon: 'shield', kind: 'primary' }), action(T('Edit ci/ci.yml', 'Modifier ci/ci.yml'), 'editCI', {}, { icon: 'edit' }), action(T('Generate the pipeline', 'Générer le pipeline'), 'generateWorkflow', {}, { icon: 'wand' }), ...kit.slotButtons('repo.ci', { repo: repoName() }, { small: false })),
        note(T('The pipeline files (.github/workflows/release.yml, .gitlab-ci.yml) are generated from ci/ci.yml: change the contract, then generate them again. A preview opens before anything is written.', 'Les fichiers de pipeline (.github/workflows/release.yml, .gitlab-ci.yml) sont générés depuis ci/ci.yml : modifiez le contrat, puis générez-les à nouveau. Un aperçu s’ouvre avant toute écriture.')),
        outputPanel('ci', T('Contract check', 'Vérification du contrat')));
    } else {
      body = panel({ title: T('Tools', 'Outils') }, actionRows([['play', T('Run a VS Code task', 'Lancer une tâche VS Code'), T('A task registered for this folder (build, test…).', 'Une tâche déclarée pour ce dossier (build, test…).'), 'runTask'], ['ci', T('Run a workflow', 'Lancer un workflow'), T('Choose the workflow and the branch.', 'Choisissez le workflow et la branche.'), 'dispatch']]));
    }
    return h('div', { class: 'stack' }, forgeNote(), errorNote('ci'), tabsRow, body);
  }

  // ---- releases ---------------------------------------------------------------------------------------------------------
  const GROUP_LABEL = { breaking: [T('Breaking changes', 'Changements incompatibles'), 'warn'], feat: [T('Features', 'Fonctionnalités'), 'sparkles'], fix: [T('Fixes', 'Corrections'), 'check'], perf: [T('Performance', 'Performance'), 'rocket'], refactor: [T('Refactoring', 'Refactorisation'), 'tools'], docs: ['Documentation', 'docs'], test: ['Tests', 'shield'], build: ['Build', 'layers'], ci: ['CI', 'ci'], chore: [T('Maintenance', 'Maintenance'), 'tools'], style: ['Style', 'edit'], revert: [T('Reverts', 'Annulations'), 'refresh'], other: [T('Other', 'Autres'), 'dot'] };
  function releasesScreen() {
    const r = V.releaseInfo;
    // the series is said once in the header: each proposal shows its version alone, the full tag on hover
    const short = tag => (r?.series && String(tag).startsWith(r.series) ? String(tag).slice(r.series.length).replace(/^v(?=\d)/, '') : String(tag));
    const advised = r?.bump;
    const bumps = r ? [['patch', T('Fixes only', 'Corrections seules')], ['minor', T('New features', 'Nouvelles fonctionnalités')], ['major', T('Breaking change', 'Changement incompatible')], ['alpha', 'Alpha'], ['beta', 'Beta'], ['rc', T('Release candidate', 'Version candidate')], ...(r.next.stable ? [['stable', T('Promote to stable', 'Passer en stable')]] : [])] : [];
    const head = panel({},
      h('div', { class: 'branch-head' },
        ic('tag'),
        h('div', { class: 'grow' }, h('div', { class: 'version-big' }, r?.latest || T('No version yet', 'Pas encore de version')), r ? h('div', { class: 'muted small' }, T('Series ', 'Série '), h('code', null, (r.series || '') + 'X.Y.Z'), r.truth ? ' · ' + T('source of truth: ', 'source de vérité : ') + ({ tag: T('the release tag', 'le tag de version'), none: T('none yet', 'aucune pour l’instant') }[r.truth.source] || r.truth.source) + (r.truth.version ? ' (' + r.truth.version + ')' : '') : '', r.other?.length ? ' · ' + T('other series: ', 'autres séries : ') + r.other.map(p => p + 'X.Y.Z').join(', ') : '') : null, h('div', { class: 'r-sub' }, r ? state(r.commits + ' ' + T('commit(s) since', 'commit(s) depuis') + (r.latest ? ' ' + r.latest : ' ' + T('the start', 'le début')), r.commits ? 'info' : 'ok') : null, r?.stable && r.stable !== r.latest ? h('span', null, T('stable: ', 'stable : ') + r.stable) : null)),
        action(T('Manifests', 'Manifestes'), 'syncManifests', {}, { icon: 'edit' }), ...kit.slotButtons('releases', { repo: repoName(), tag: r?.latest || '' }, { small: false })),
      r ? h('div', { class: 'panel-f', style: 'display:block' }, h('p', { class: 'muted small', style: 'margin:0 0 8px' }, advised ? T('Advised from the commits: ', 'Conseillé d’après les commits : ') + advised + ' → ' + r.next[advised] : T('No change since the last version.', 'Aucun changement depuis la dernière version.')),
        h('div', { class: 'bumps' }, ...bumps.map(([id, label]) => h('button', { class: 'bump' + (id === advised ? ' advised' : ''), title: r.next[id], onclick: () => request('createRelease', { tag: r.next[id] }) }, h('code', null, short(r.next[id])), h('small', null, label + ' · ' + T('draft', 'brouillon')))))) : null);
    const groups = r ? Object.entries(r.groups).sort(([a], [b]) => Object.keys(GROUP_LABEL).indexOf(a) - Object.keys(GROUP_LABEL).indexOf(b)) : [];
    const changes = panel({ title: T('Changes since the last version', 'Changements depuis la dernière version'), sub: r ? String(r.commits) : '' },
      !r ? empty('tag', T('Reading…', 'Lecture…'), '') : groups.length ? h('div', null, ...groups.map(([k, list]) => h('div', null, h('div', { class: 'zone-group' }, (GROUP_LABEL[k] || [k])[0] + ' · ' + list.length), rows(...list.slice(0, 40).map(c => row({ title: c.subject, sub: [h('code', null, c.sha), h('span', null, c.author), h('span', null, ago(c.date))] })))))) : h('p', { class: 'muted', style: 'padding:14px;margin:0' }, T('Nothing new since the last version.', 'Rien de nouveau depuis la dernière version.')));
    const warned = (r?.warnings || []).map(w => w.id === 'unfetched'
      ? note(T('The forge has version tags this clone has not fetched: ', 'La forge a des tags de version que ce clone n’a pas récupérés : ') + w.tags.slice(0, 3).join(', ') + (w.tags.length > 3 ? '…' : '') + '.', 'warn', btn(T('Fetch the tags', 'Récupérer les tags'), () => hostReq('release:fetch'), { small: true }))
      : w.id === 'behind' ? note(T('Counted from ', 'Compté depuis ') + (w.local || T('the start', 'le début')) + T(' locally; the last version is ', ' en local ; la dernière version est ') + w.latest + '.', 'info')
      : w.id === 'manifest' && w.ahead ? note(w.file + T(' is at ', ' est à ') + w.version + T(', not tagged yet (last tag ', ', pas encore taguée (dernier tag ') + w.tag + ').', 'info', action(T('Draft ', 'Préparer ') + short(w.next), 'createRelease', { tag: w.next }, { small: true, title: w.next }), action(T('Align the manifests on ', 'Aligner les manifestes sur ') + short(w.tag), 'syncManifests', { tag: w.tag }, { small: true }))
      : w.id === 'manifest' ? note(w.file + T(' says ', ' indique ') + w.version + T(', behind the last tag ', ', en retard sur le dernier tag ') + w.tag + '.', 'warn', action(T('Align the manifests', 'Aligner les manifestes'), 'syncManifests', { tag: w.tag }, { small: true }))
      : w.id === 'product-copy' ? note(T('corral.product.json repeats the version (', 'corral.product.json recopie la version (') + w.version + T('), which belongs to ', '), qui appartient à ') + (w.source === 'tag' ? T('the release tag', 'au tag de version') : w.source) + (w.expected ? ' (' + w.expected + ')' : '') + '.', 'warn', btn(T('Remove the copy', 'Retirer la copie'), () => hostReq('release:align'), { small: true }))
      : w.id === 'version-file' ? note(T('VERSION says ', 'VERSION indique ') + w.version + T(', the last tag is ', ', le dernier tag est ') + w.expected + '.', 'warn', action(T('Align the manifests', 'Aligner les manifestes'), 'syncManifests', { tag: r.latest }, { small: true }))
      : w.id === 'unreleased' ? note(w.tag + T(' has no release on the forge yet.', ' n’a pas encore de version publiée sur la forge.'), 'info', action(T('Recover from the tag', 'Récupérer depuis le tag'), 'recoverRelease', { tag: w.tag }, { small: true }))
      : null);
    const actionResult = Array.isArray(results.releaseAction) && results.releaseAction.length ? panel({ title: T('Last action', 'Dernière action'), actions: [btn('', () => { results.releaseAction = null; kit.render(); }, { icon: 'close', kind: 'quiet', small: true, title: T('Close', 'Fermer') })] }, resultRows(results.releaseAction)) : null;
    const releases = panel({ title: T('Releases on the forge', 'Versions sur la forge'), actions: [action(T('Publish a draft', 'Publier un brouillon'), 'publishRelease', {}, { small: true, icon: 'upload' }), action(T('Recover from a tag', 'Récupérer depuis un tag'), 'recoverRelease', {}, { small: true }), action('', 'releases', {}, { icon: 'refresh', kind: 'quiet', small: true, title: T('Refresh', 'Actualiser') })] }, resultRows(results.releases) || empty('tag', isBusy('releases') ? T('Loading…', 'Chargement…') : T('Not loaded yet', 'Pas encore chargées'), ''));
    const tagsPanel = r?.tags?.length ? panel({ title: 'Tags', sub: String(r.tags.length) }, rows(...r.tags.slice(0, 20).map(x => row({ icon: 'tag', title: x.name, mono: true, sub: [x.sha ? h('code', null, x.sha) : null, x.date ? h('span', null, ago(x.date)) : null, !x.version ? tag(T('not a version', 'pas une version')) : !x.series ? tag(T('other series', 'autre série')) : null, x.remoteOnly ? tag(T('on the forge only', 'sur la forge seulement')) : null, x.series && x.released === false ? tag(T('no release', 'sans version publiée')) : null] })))) : null;
    return h('div', { class: 'stack' }, forgeNote(), errorNote('releases'),
      panel({title:T('Prepare the delivery','Préparer la livraison'),actions:[action(T('Prepare in one click','Préparer en un clic'),'prepareDelivery',{}, {kind:'primary',icon:'play'})]},
        h('div',{class:'panel-b stack sm'},h('div',{class:'ops-chain'},...[T('Local changes','Modifications locales'),T('Commit & push','Commit & push'),T('PR & CI','PR & CI'),T('Merge & clean','Fusion & nettoyage')].map(label=>h('div',{class:'ops-step'},h('strong',null,label)))),
          h('p',{class:'muted small'},T('Commit the listed local changes on a work branch, publish, open/reuse a pull request, wait for checks, merge and clean up the merged branch. GitHub only. The release itself stays a separate action; required approvals or failed CI stop delivery.','Commitez les modifications locales listées sur une branche de travail, publiez, ouvrez/réutilisez une PR, attendez les contrôles, fusionnez et nettoyez la branche fusionnée. GitHub uniquement. La release reste une action séparée ; les validations requises ou une CI en échec arrêtent la livraison.')),
          model.state ? state(model.state.branch+' · '+model.state.files.length+' '+T('changed files','fichiers modifiés'),model.state.files.length?'warn':'info'):null,
          results.delivery?resultRows(results.delivery):null)),
      ...warned, head, actionResult, h('div', { class: 'cols' }, changes, h('div', { class: 'stack' }, releases, tagsPanel)));
  }

  // ---- documents --------------------------------------------------------------------------------------------------------
  async function newDocument(key) {
    const d = V.docs;
    const templates = d?.pack?.templates?.filter(x => x.exists) || [];
    const versions = d?.data.versions.map(v => v.version) || [];
    const r = await ask({
      title: T('New document', 'Nouveau document'), confirm: T('Create', 'Créer'),
      text: d?.pack?.ok ? '' : T('No assets pack: the blank base is used. Create the pack from the Templates tab.', 'Pas de pack d’assets : la base vierge est utilisée. Créez le pack depuis l’onglet Modèles.'),
      fields: [
        { id: 'key', label: T('Template', 'Modèle'), type: 'select', value: key || templates[0]?.key || 'blank', onchange: (v, c) => { if (!c.ref.dataset.edited && d?.refs?.[v]) c.ref.value = d.refs[v]; }, options: [...templates.map(x => ({ value: x.key, label: x.key + ' · ' + x.label + (x.use ? ' (' + x.use + ')' : '') })), { value: 'blank', label: T('Blank document', 'Document vierge') }] },
        { id: 'ref', label: T('Reference', 'Référence'), value: d?.refs?.[key || templates[0]?.key || 'blank'] || d?.nextRef || 'DOC-001', mono: true, required: true, onchange: (v, c) => { c.ref.dataset.edited = '1'; }, hint: d?.prefixSet ? T('Prefix from CORRAL_DOC_PREFIX, code of the template, next number.', 'Préfixe de CORRAL_DOC_PREFIX, code du modèle, numéro suivant.') : T('Set CORRAL_DOC_PREFIX in corral.env to choose the prefix.', 'Définissez CORRAL_DOC_PREFIX dans corral.env pour choisir le préfixe.'), pattern: /^[A-Z][A-Z0-9]{1,7}-[A-Z0-9]+(?:-[A-Z0-9]+)*$/i, patternHint: T('PREFIX-NNN, for example FLP-ARC-001', 'PRÉFIXE-NNN, par exemple FLP-ARC-001') },
        { id: 'title', label: T('Title (optional)', 'Titre (facultatif)'), placeholder: T('Derived from the product and the template', 'Déduit du produit et du modèle') },
        { id: 'version', label: 'Version', type: 'select', value: versions.at(-1) || 'v0.1', options: versions.length ? versions : ['v0.1'] },
      ],
    });
    if (r) hostReq('doc:create', { key: r.key, ref: r.ref.toUpperCase(), title: r.title, version: r.version });
  }
  const docRel = doc => 'documentation/' + doc.version + '/' + doc.file;
  function openDoc(doc, mode) { if (!leaveEditor()) return; V.doc = { file: docRel(doc), title: doc.title, zones: null }; V.fill = {}; V.docMode = mode || V.docMode || 'edit'; V.editor = null; V.source = null; hostReq('doc:fields', { file: docRel(doc) }); hostReq('doc:source', { file: docRel(doc) }); kit.render(); }
  /** Leaving a document with unsaved edits asks first (the edits live in the page until saved). */
  function leaveEditor() { return !V.editor?.dirty() || window.confirm(T('Leave without saving the edits?', 'Quitter sans enregistrer les modifications ?')); }
  const editorLib = window.corralEditor ? window.corralEditor(kit) : null;
  /** The editor keeps its own DOM between renders (the caret and the edits stay); rebuilt only when the file changed on disk. */
  function mountEditor(source) {
    if (V.editor && V.source && V.source.revision === source.revision) return;
    if (V.editor?.dirty() && V.source?.file === source.file && V.source.revision !== source.revision && !V.saving) { toast(T('The document changed on disk: save to compare, or reload.', 'Le document a changé sur le disque : enregistrez pour comparer, ou rechargez.'), 'warn'); return; }
    V.source = source; V.saving = false;
    V.editor = editorLib?.create(source, {
      dirty: n => { const b = document.getElementById('ed-save'); if (b) b.disabled = !n; const s = document.getElementById('ed-state'); if (s) s.textContent = n ? n + T(' block(s) changed', ' bloc(s) modifié(s)') : T('Saved', 'Enregistré'); },
      addBlock: (after, kind) => { if (V.editor?.dirty()) return toast(T('Save first, then add the block.', 'Enregistrez d’abord, puis ajoutez le bloc.'), 'info'); hostReq('doc:block', { file: V.doc.file, after, kind }); },
      remove: id => { if (V.editor?.dirty()) return toast(T('Save first, then remove the block.', 'Enregistrez d’abord, puis retirez le bloc.'), 'info'); hostReq('doc:block', { file: V.doc.file, remove: id }); },
      image: token => hostReq('doc:image', { file: V.doc.file, token }),
    }) || null;
    V.editor?.el.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveEditor(); } });
  }
  function saveEditor() {
    if (!V.editor?.dirty()) return;
    V.saving = true;
    hostReq('doc:save', { file: V.doc.file, revision: V.source.revision, changes: V.editor.changes() });
  }
  function editorView() {
    const d = V.doc;
    if (!editorLib) return note(T('The editor could not load.', 'L’éditeur n’a pas pu se charger.'), 'bad');
    if (!V.editor) return panel({}, empty('docs', T('Opening the editor…', 'Ouverture de l’éditeur…'), ''));
    return h('div', { class: 'stack' },
      h('div', { class: 'ed-bar' }, h('span', { class: 'muted small grow', id: 'ed-state' }, V.editor.dirty() ? V.editor.dirty() + T(' block(s) changed', ' bloc(s) modifié(s)') : T('What you see is what is exported. Ctrl+S saves.', 'Ce que vous voyez est ce qui est exporté. Ctrl+S enregistre.')),
        btn(T('Reload', 'Recharger'), () => { if (leaveEditor()) { V.editor = null; V.source = null; hostReq('doc:source', { file: d.file }); kit.render(); } }, { icon: 'refresh', kind: 'quiet' }),
        h('button', { class: 'btn primary', id: 'ed-save', disabled: !V.editor.dirty(), onclick: saveEditor }, ic('check'), h('span', null, T('Save', 'Enregistrer')))),
      V.editor.el);
  }
  const STATUSES = () => lang === 'fr' ? ['Brouillon', 'En revue', 'Validé'] : ['Draft', 'In review', 'Approved'];
  const CORRAL_DOC = /^documentation\/v\d+\.\d+\/[^/]+\.md$/;
  const AUDIENCE_LABEL = () => [{ value: 'public', label: T('Public: free to share', 'Public : diffusion libre') }, { value: 'team', label: T('Team: the project teams', 'Équipe : les équipes du projet') }, { value: 'internal', label: T('Internal: the organization', 'Interne : l’organisation') }, { value: 'audit', label: T('Audit: everything, with document control', 'Audit : tout, avec le suivi des documents') }];
  /** One document, with the cover, the brand and the running header and footer of its audience; written in Outputs, then opened. */
  async function exportDoc(rel, format) {
    const r = await ask({ title: T('Export ', 'Exporter ') + format.toUpperCase(), confirm: T('Export', 'Exporter'), text: T('Blocks meant for a higher audience are left out; secrets are masked.', 'Les blocs destinés à une audience plus élevée sont retirés ; les secrets sont masqués.'), fields: [{ id: 'audience', label: T('Audience', 'Audience'), type: 'select', value: V.audience, options: AUDIENCE_LABEL() }] });
    if (!r) return;
    V.audience = r.audience;
    if (CORRAL_DOC.test(rel)) hostReq('doc:export', { file: rel, audience: r.audience, format });
    else request('docExport', { name: rel, audience: r.audience, lang: '', format }, 'docs');
  }
  const previewDoc = rel => { V.docsTab = 'publish'; V.pubDoc = rel; V.preview = null; V.doc = null; request('library', {}, 'docs'); request('docView', { name: rel, audience: V.audience, lang: '' }, 'docs'); };
  const docMenu = rel => [
    [T('Open in the editor', 'Ouvrir dans l’éditeur'), 'edit', () => hostReq('doc:open', { file: rel, preview: true })],
    [T('Insert a schema', 'Insérer un schéma'), 'layers', () => hostReq('doc:schema', { file: rel })],
    [T('Refresh the automatic zones', 'Rafraîchir les zones automatiques'), 'refresh', () => hostReq('doc:auto', { file: rel })],
    'sep',
    ...STATUSES().map(st => [T('Status: ', 'Statut : ') + st, 'check', () => hostReq('doc:auto', { file: rel, status: st })]),
    'sep',
    [T('Preview the export', 'Aperçu de l’export'), 'eye', () => previewDoc(rel)],
    ...['md', 'html', 'pdf'].map(fmt => [T('Export ', 'Exporter ') + fmt.toUpperCase() + '…', 'download', () => exportDoc(rel, fmt)]),
    'sep',
    [T('Remove (kept in the backups)', 'Retirer (gardé dans les sauvegardes)'), 'trash', () => hostReq('doc:remove', { file: rel }), 'danger'],
  ];

  function fillView() {
    const d = V.doc;
    if (!d.zones) return panel({}, empty('docs', T('Reading the document…', 'Lecture du document…'), ''));
    const filledNow = Object.values(V.fill).filter(v => v.value.trim()).length;
    const groups = [];
    for (const z of d.zones) { const g = groups.at(-1); if (g && g.section === z.section) g.zones.push(z); else groups.push({ section: z.section, zones: [z] }); }
    const set = (z, value) => {
      V.fill[z.k] = { hint: z.hint, value };
      document.getElementById('zone-box-' + z.k)?.classList.toggle('changed', !!value.trim());
      const n = Object.values(V.fill).filter(v => v.value.trim()).length;
      const count = document.getElementById('fill-count'), save = document.getElementById('fill-save');
      if (count) count.textContent = n ? n + ' ' + T('zone(s) ready to save', 'zone(s) prête(s) à enregistrer') : T('Fill what you know; the rest can wait.', 'Remplissez ce que vous savez ; le reste peut attendre.');
      if (save) save.disabled = !n;
    };
    const control = z => {
      const cur = V.fill[z.k]?.value ?? '';
      const id = 'zone-' + z.k;
      if (z.kind === 'choice') {
        return h('div', { class: 'stack xs' }, h('div', { class: 'choices' }, ...z.choices.map(c => h('button', { class: cur === c ? 'on' : '', type: 'button', onclick: () => { set(z, cur === c ? '' : c); kit.render(); } }, c))));
      }
      if (z.kind === 'date') {
        const input = h('input', { class: 'input', id, value: cur, placeholder: z.hint, oninput: e => set(z, e.target.value) });
        const today = new Date(); const p = n => String(n).padStart(2, '0');
        return h('div', { class: 'row' }, input, btn(T('Today', 'Aujourd’hui'), () => { set(z, p(today.getDate()) + '/' + p(today.getMonth() + 1) + '/' + today.getFullYear() + (/,/.test(z.hint) ? ', ' : '')); kit.renderKeepFocus(); }, { small: true }));
      }
      if (z.kind === 'long' || z.inFence) return h('textarea', { class: 'input' + (z.inFence ? ' mono' : ''), id, rows: z.inFence ? 2 : 3, placeholder: z.hint, oninput: e => set(z, e.target.value) }, cur);
      return h('input', { class: 'input', id, value: cur, placeholder: z.hint, oninput: e => set(z, e.target.value) });
    };
    const left = d.total;
    return h('div', { class: 'stack' },
      h('div', { class: 'toolbar' },
        btn(T('All documents', 'Tous les documents'), () => { if (!leaveEditor()) return; V.doc = null; V.editor = null; kit.render(); }, { icon: 'chevronLeft', kind: 'quiet' }),
        h('div', { class: 'grow', style: 'min-width:0' }, h('div', { class: 'strong ellipsis' }, d.title), h('div', { class: 'r-sub mono' }, d.file)),
        state(left ? left + ' ' + T('zone(s) to fill', 'zone(s) à remplir') : T('complete', 'complet'), left ? 'warn' : 'ok'),
        segmented([{ id: 'edit', label: T('Editor', 'Éditeur') }, { id: 'fill', label: T('Zones to fill', 'Zones à remplir'), count: left || undefined }], V.docMode || 'edit', v => { if (v === 'fill' && !leaveEditor()) return; if (v === 'fill') V.editor = null; V.docMode = v; if (v === 'edit' && !V.editor) hostReq('doc:source', { file: d.file }); kit.render(); }),
        btn('', () => hostReq('doc:open', { file: d.file, preview: true }), { icon: 'edit', kind: 'quiet', title: T('Open the Markdown source', 'Ouvrir la source Markdown') }),
        menuBtn(docMenu(d.file), { small: false })),
      (V.docMode || 'edit') === 'edit' ? editorView() : null,
      V.docMode === 'fill' && !left ? panel({}, empty('check', T('Every zone is filled', 'Toutes les zones sont remplies'), T('Write freely in the editor, preview or export it.', 'Écrivez librement dans l’éditeur, prévisualisez-le ou exportez-le.'), btn(T('Preview the export', 'Aperçu de l’export'), () => previewDoc(d.file), { icon: 'eye' }))) : null,
      V.docMode === 'fill' && left ? panel({ title: T('Zones to fill', 'Zones à remplir'), sub: T('Filled zones become plain text in the document.', 'Les zones remplies deviennent du texte normal dans le document.') },
        h('div', null, ...groups.flatMap(g => [g.section ? h('div', { class: 'zone-group' }, g.section) : null, ...g.zones.map(z => h('div', { class: 'zone' + ((V.fill[z.k]?.value || '').trim() ? ' changed' : ''), id: 'zone-box-' + z.k },
          h('div', { class: 'zone-h' }, h('span', { class: 'hint' }, z.hint), h('span', { class: 'faint small' }, T('line ', 'ligne ') + z.line)),
          z.context ? h('div', { class: 'zone-ctx' }, z.context) : null,
          control(z)))])),
        h('div', { class: 'panel-f', style: 'position:sticky;bottom:0;background:var(--bg)' }, h('span', { class: 'muted small grow', id: 'fill-count' }, filledNow ? filledNow + ' ' + T('zone(s) ready to save', 'zone(s) prête(s) à enregistrer') : T('Fill what you know; the rest can wait.', 'Remplissez ce que vous savez ; le reste peut attendre.')), (() => { const b = btn(T('Save', 'Enregistrer'), () => hostReq('doc:fill', { file: d.file, revision: d.revision, values: V.fill }), { kind: 'primary', disabled: !filledNow }); b.id = 'fill-save'; return b; })())) : null,
      V.docMode === 'fill' && d.autos?.length ? panel({ title: T('Automatic zones', 'Zones automatiques'), actions: [btn(T('Refresh', 'Rafraîchir'), () => hostReq('doc:auto', { file: d.file }), { small: true, icon: 'refresh' })] }, h('dl', { class: 'kv', style: 'padding:14px' }, ...d.autos.flatMap(a => [h('dt', { class: 'mono small' }, a.key), h('dd', { class: a.value === null ? 'faint' : '' }, a.value === null ? T('not resolved', 'non résolue') : a.value.length > 160 ? a.value.slice(0, 160) + '…' : a.value)]))) : null);
  }

  function docsList() {
    const d = V.docs;
    if (!d) return panel({}, empty('docs', T('Reading the documents…', 'Lecture des documents…'), ''));
    const pack = d.pack;
    const version = d.data.versions.find(v => v.version === V.docVersion);
    const docs = version?.docs || [];
    return h('div', { class: 'stack' },
      !pack?.ok ? note(T('No assets pack found: documents can only start from the blank base. The pack holds the templates, schemas, logos and brand guidelines.', 'Aucun pack d’assets trouvé : les documents ne peuvent partir que de la base vierge. Le pack porte les modèles, schémas, logos et la charte.'), 'warn', btn(T('Create the pack', 'Créer le pack'), () => post('pack:create'), { small: true, kind: 'primary' })) : null,
      h('div', { class: 'toolbar' },
        btn(T('New document', 'Nouveau document'), () => newDocument(), { icon: 'plus', kind: 'primary' }),
        d.data.versions.length ? segmented(d.data.versions.map(v => ({ id: v.version, label: v.version, count: v.docs.length })), V.docVersion, v => { V.docVersion = v; kit.render(); }) : null,
        h('span', { class: 'grow' }),
        version ? btn(T('Consolidated documentation', 'Documentation consolidée'), async () => {
          const r = await ask({ title: T('Consolidated documentation', 'Documentation consolidée'), confirm: T('Generate', 'Générer'), text: T('Every document of ', 'Chaque document de ') + version.version + T(', assembled into one document in .corral/out/docs/: cover, table of contents, the brand, fonts and logos of the pack, running header and footer of the audience, page numbers.', ', assemblé en un seul document dans .corral/out/docs/ : couverture, table des matières, charte, polices et logos du pack, en-tête et pied de page de l’audience, numéros de page.'), fields: [{ id: 'audience', label: T('Audience', 'Audience'), type: 'select', value: 'internal', options: AUDIENCE_LABEL() }, { id: 'pdf', label: 'PDF', type: 'select', value: 'no', options: [{ value: 'no', label: T('No (Markdown and HTML)', 'Non (Markdown et HTML)') }, { value: 'yes', label: T('Yes, with Chrome or Edge', 'Oui, avec Chrome ou Edge') }] }] });
          if (r) hostReq('doc:consolidate', { audience: r.audience, pdf: r.pdf === 'yes', open: true });
        }, { icon: 'download' }) : null,
        version ? btn(T('New version', 'Nouvelle version'), () => hostReq('doc:version', { from: version.version }), { icon: 'layers' }) : null,
        ...kit.slotButtons('docs', { repo: repoName(), version: version?.version || '' }, { small: false }),
        btn('', () => hostReq('doc:list'), { icon: 'refresh', kind: 'quiet', title: T('Refresh', 'Actualiser') })),
      panel({ title: version ? 'documentation/' + version.version : T('Documents', 'Documents'), sub: docs.length ? docs.length + ' · ' + docs.filter(x => !x.left).length + ' ' + T('complete', 'complets') : '' },
        docs.length ? rows(...docs.map(doc => row({
          icon: 'docs', title: doc.title, onTitle: () => openDoc(doc),
          sub: [h('span', { class: 'mono' }, doc.ref || doc.file), state(doc.left ? doc.left + ' ' + T('to fill', 'à remplir') : T('complete', 'complet'), doc.left ? 'warn' : 'ok'), doc.problems.length ? state(doc.problems[0], 'bad') : null],
          actions: [doc.left ? btn(T('Fill', 'Remplir'), () => openDoc(doc, 'fill'), { small: true }) : null, btn(T('Edit', 'Éditer'), () => openDoc(doc, 'edit'), { small: true, icon: 'edit' }), menuBtn(docMenu(docRel(doc)))],
        }))) : empty('docs', T('No document yet', 'Aucun document pour l’instant'), T('Start from a template of the assets pack: its zones are listed here to fill.', 'Partez d’un modèle du pack d’assets : ses zones sont listées ici pour être remplies.'), btn(T('New document', 'Nouveau document'), () => newDocument(), { icon: 'plus', kind: 'primary' }))));
  }

  function packView() {
    const p = V.pack;
    const st = p?.status;
    if (!p) return panel({}, empty('layers', T('Looking for the assets pack…', 'Recherche du pack d’assets…'), ''));
    if (!p.dir || !st?.metadata) return panel({}, empty('layers', T('No assets pack', 'Pas de pack d’assets'), T('Corral looks for ', 'Corral cherche ') + p.expected + T(' next to the workspace, or CORRAL_ASSETS in corral.env. A new pack comes with the 34 templates and 17 schemas of the Flipova kit; logos are yours to add.', ' à côté de l’espace de travail, ou CORRAL_ASSETS dans corral.env. Un nouveau pack vient avec les 34 modèles et 17 schémas du kit Flipova ; les logos restent à ajouter.'), btn(T('Create the pack', 'Créer le pack'), () => post('pack:create'), { icon: 'plus', kind: 'primary' })));
    const images = Object.entries(st.images || {});
    return h('div', { class: 'stack' },
      h('div', { class: 'toolbar' }, state(st.brand || p.dir.split(/[\\/]/).pop(), st.ok ? 'ok' : 'warn'), h('span', { class: 'mono muted small ellipsis grow' }, p.dir), btn(T('Open the pack', 'Ouvrir le pack'), () => post('pack:open'), { icon: 'folder' })),
      st.problems.length ? note(st.problems.slice(0, 4).join(' · '), 'warn') : null,
      h('div', { class: 'cols' },
        panel({ title: T('Templates', 'Modèles'), sub: String(st.templates.length) }, rows(...st.templates.map(x => row({ icon: x.exists ? 'docs' : 'warn', title: x.key + ' · ' + x.label, sub: [x.use ? h('span', null, x.use) : null, !x.exists ? state(T('file missing', 'fichier manquant'), 'bad') : null], actions: [x.exists ? btn(T('Use', 'Utiliser'), () => newDocument(x.key), { small: true }) : null] })))),
        h('div', { class: 'stack' },
          panel({ title: T('Brand', 'Charte') }, rows(...images.map(([k, ok]) => row({ title: k, sub: [state(ok ? T('present', 'présent') : T('missing: add it in visuals/logos', 'manquant : à ajouter dans visuals/logos'), ok ? 'ok' : 'warn')] })), ...Object.entries(st.design || {}).map(([k, ok]) => row({ title: 'design/' + k, mono: true, sub: [state(ok ? T('present', 'présent') : T('missing', 'manquant'), ok ? 'ok' : 'warn')] })))),
          panel({ title: T('Schemas', 'Schémas'), sub: String(st.schemas.length) }, rows(...st.schemas.map(x => row({ icon: 'layers', title: x.title, sub: [h('span', { class: 'mono' }, x.id), x.md ? null : state(T('missing', 'manquant'), 'bad')] })))))));
  }

  function publishView() {
    const L = V.library;
    if (!L) return panel({}, empty('docs', T('Reading the library…', 'Lecture de la bibliothèque…'), ''));
    const names = L.names.filter(n => n.startsWith('documentation/') || /readme/i.test(n));
    const doc = { name: V.pubDoc, audience: V.audience, lang: V.audience === 'public' ? V.pubLang : '' };
    const md = window.markdownit ? window.markdownit({ html: false }).disable(['image', 'link', 'autolink']) : null;
    const paper = V.preview && V.preview.name === V.pubDoc ? h('div', { class: 'paper' }) : null;
    if (paper && md) paper.innerHTML = md.render(V.preview.source);
    const tr = V.translations;
    const seg = tr?.rows?.[Math.min(V.tIndex, (tr.rows.length || 1) - 1)];
    return h('div', { class: 'stack' },
      panel({ title: T('Export', 'Export'), sub: T('Corral sections are filtered by audience; public text can be translated.', 'Les sections Corral sont filtrées par audience ; le texte public peut être traduit.') },
        h('div', { class: 'panel-b row', style: 'align-items:flex-end' },
          field(T('Document', 'Document'), h('select', { class: 'input', style: 'min-width:280px', onchange: e => { V.pubDoc = e.target.value; V.preview = null; kit.render(); } }, ...names.map(n => h('option', { value: n, selected: n === V.pubDoc }, n)))),
          field(T('Audience', 'Audience'), h('select', { class: 'input', onchange: e => { V.audience = e.target.value; V.preview = null; kit.render(); } }, ...['internal', 'team', 'audit', 'public'].map(a => h('option', { value: a, selected: a === V.audience }, a)))),
          V.audience === 'public' ? field(T('Language', 'Langue'), h('select', { class: 'input', onchange: e => { V.pubLang = e.target.value; kit.render(); } }, h('option', { value: '' }, T('original', 'original')), ...L.languages.map(l => h('option', { value: l, selected: l === V.pubLang }, l)))) : null,
          h('span', { class: 'grow' }),
          action(T('Preview', 'Aperçu'), 'docView', doc, { icon: 'eye', kind: 'primary', disabled: !V.pubDoc }),
          ...['md', 'html', 'pdf'].map(fmt => CORRAL_DOC.test(V.pubDoc || '') && !(V.audience === 'public' && V.pubLang) ? btn(fmt.toUpperCase(), () => hostReq('doc:export', { file: V.pubDoc, audience: V.audience, format: fmt }), { icon: 'download' }) : action(fmt.toUpperCase(), 'docExport', { ...doc, format: fmt }, { icon: 'download', disabled: !V.pubDoc }))),
        V.preview?.missing ? h('div', { class: 'panel-f' }, state(V.preview.missing + ' ' + T('untranslated segment(s)', 'segment(s) non traduit(s)'), 'warn')) : null,
        paper),
      panel({ title: T('Translations and sites', 'Traductions et sites'), actions: [action(T('Translate (DeepL)', 'Traduire (DeepL)'), 'translateDocs', {}, { small: true }), action(T('Documentation site', 'Site de documentation'), 'generateDocsSite', {}, { small: true })] },
        L.languages.length ? h('div', { class: 'panel-b row' }, h('span', { class: 'muted small' }, T('Caches: ', 'Caches : ')), ...L.languages.map(l => btn(l, () => { V.tIndex = 0; request('translationRows', { lang: l }, 'docs'); }, { small: true, kind: tr?.lang === l ? 'primary' : '' }))) : h('p', { class: 'muted', style: 'padding:14px;margin:0' }, T('No translation cache yet (documentation/i18n/<lang>.json).', 'Pas encore de cache de traduction (documentation/i18n/<langue>.json).')),
        seg ? h('div', { class: 'panel-b stack sm', style: 'border-top:1px solid var(--line)' },
          h('div', { class: 'row' }, h('span', { class: 'strong' }, tr.lang + ' · ' + (V.tIndex + 1) + ' / ' + tr.rows.length), h('span', { class: 'grow' }), btn('', () => { V.tIndex = Math.max(0, V.tIndex - 1); kit.render(); }, { icon: 'up', small: true, title: T('Previous', 'Précédent'), disabled: V.tIndex === 0 }), btn('', () => { V.tIndex = Math.min(tr.rows.length - 1, V.tIndex + 1); kit.render(); }, { icon: 'down', small: true, title: T('Next', 'Suivant'), disabled: V.tIndex >= tr.rows.length - 1 }), action(T('Open JSON', 'Ouvrir le JSON'), 'translationEdit', { lang: tr.lang }, { small: true, kind: 'quiet' })),
          h('p', { style: 'margin:0' }, seg.src),
          (() => { const ta = h('textarea', { class: 'input', id: 'tr-' + seg.key, rows: 3 }); ta.value = seg.tgt; return h('div', { class: 'row', style: 'align-items:flex-end' }, h('div', { class: 'grow' }, ta), btn(T('Apply', 'Appliquer'), () => request('translationUpdate', { lang: tr.lang, key: seg.key, src: seg.src, previous: seg.tgt, version: tr.version, value: ta.value }, 'docs'), { kind: 'primary' })); })(),
          tr.dirty ? state(T('Unsaved: save the JSON tab in VS Code before exporting.', 'Non enregistré : enregistrez l’onglet JSON dans VS Code avant d’exporter.'), 'warn') : null) : null));
  }

  function docsScreen() {
    if (V.doc && V.docsTab === 'docs') return h('div', { class: 'stack' }, errorNote('docs'), fillView());
    return h('div', { class: 'stack' }, errorNote('docs'),
      tabs([{ id: 'docs', label: T('Documents', 'Documents') }, { id: 'pack', label: T('Templates and brand', 'Modèles et charte') }, { id: 'publish', label: T('Publication', 'Publication') }], V.docsTab, id => { V.docsTab = id; if (id === 'publish' && !V.library) request('library', {}, 'docs'); if (id === 'pack') post('pack:status'); kit.render(); }),
      V.docsTab === 'pack' ? packView() : V.docsTab === 'publish' ? publishView() : docsList());
  }

  // ---- flows --------------------------------------------------------------------------------------------------------------
  const flows = (() => {
    const G = typeof CorralGraph !== 'undefined' ? CorralGraph : null;
    const W = 220, H = 82;
    const presets = () => ({
      [T('Project overview', 'Vue d’ensemble')]: ['diagnostics', 'issues', 'pullRequests', 'pipelines', 'releases'],
      [T('Local audit', 'Audit local')]: ['inventory', 'inspectCI', 'scanSecrets', 'diagnostics'],
      [T('Feature delivery', 'Livraison d’une fonctionnalité')]: ['issues', 'switchBranch', 'task', 'runTask', 'publish', 'review', 'pipelines'],
      [T('Release checklist', 'Préparation d’une version')]: ['inventory', 'inspectCI', 'scanSecrets', 'prepareDelivery', 'pipelines', 'calculateVersion', 'syncManifests', 'createRelease', 'publishRelease'],
      [T('Empty canvas', 'Canevas vide')]: [],
    });
    let repoId, revision, nodes = [], sel = null, wire = null, dirty = false, notice = '', history = [];
    let viewMode = 'list';
    let queue = [], running = null, runningId = null, response, pan = { x: 24, y: 24 }, zoom = 1, needFit = true;
    const reports = new Map();
    const kindIcon = k => (k === 'task' ? 'check' : G.reads[k] ? 'search' : 'play');
    function reset() { repoId = undefined; running = null; runningId = null; queue = []; response = undefined; }
    function load(m) {
      if (!G || m.selected === repoId && (dirty || revision === m.flow?.revision)) return;
      repoId = m.selected; revision = m.flow?.revision;
      nodes = structuredClone(m.flow?.nodes ?? G.template(presets()[T('Local audit', 'Audit local')]));
      sel = nodes[0]?.id ?? null; wire = null; history = []; reports.clear(); notice = ''; dirty = false; needFit = true;
    }
    function change(edit) {
      if (running) return;
      const before = structuredClone(nodes);
      try { edit(); G.normalize(nodes); history.push(before); if (history.length > 40) history.shift(); dirty = true; notice = ''; }
      catch (e) { nodes = before; notice = e.message; }
      kit.render();
    }
    function next() {
      running = queue.shift(); response = undefined;
      if (running) runningId = request(running.kind, running.kind === 'flowCommand' ? {command:running.command || ''} : {}, 'flows');
      kit.render();
    }
    const result = (id, data) => { if (running && id === runningId) response = data; };
    const error = (id, message) => { if (running && id === runningId) { reports.set(running.id,[{name:message,ok:false}]); sel=running.id; running=null; runningId=null; queue=[]; notice=message; } };
    function idle(id) {
      if (!running || id !== runningId) return;
      const step = running; running = null; runningId = null;
      if (Array.isArray(response)) reports.set(step.id, response);
      const automatic = Object.hasOwn(G.reads, step.kind) || step.kind === 'prepareDelivery' || (step.kind === 'flowCommand' && G.readOnlyCommand(step.command));
      if (automatic && Array.isArray(response) && !response.some(r => r.ok === false || r.conclusion === 'failure')) {
        const n = nodes.find(x => x.id === step.id); if (n) { n.done = true; dirty = true; }
      } else {
        queue = []; sel = step.id;
        notice = T('Stopped: review the result or confirm the manual step before continuing.', 'Arrêt : vérifiez le résultat ou validez l’étape manuelle avant de poursuivre.');
      }
      if (queue.length) next(); else if (!notice) notice = T('Checks done. Save to keep the progress.', 'Contrôles terminés. Enregistrez pour garder l’avancement.');
    }
    const saved = flow => { revision = flow.revision; dirty = false; notice = T('Saved in this workspace.', 'Enregistré dans cet espace de travail.'); };

    function draw() {
      if (!G) return panel({}, empty('flow', 'graph.js', ''));
      const plan = G.batch(nodes);
      const automation = G.batch(nodes, {delivery:true});
      const current = nodes.find(n => n.id === sel);
      const stepState = n => running?.id === n.id ? state(T('Running','En cours'),'run') : reports.get(n.id)?.some(r=>r.ok===false||r.conclusion==='failure') ? state(T('Blocked','Bloquée'),'bad') : n.done ? state(T('Done','Terminée'),'ok') : G.ready(nodes,n) ? state(T('Ready','Prête'),'info') : state(T('Waiting','En attente'),'off');
      const viewport = h('div', { class: 'viewport', tabindex: '0', 'aria-label': T('Flow canvas', 'Canevas du parcours') });
      const gridBg = h('div', { class: 'grid-bg' });
      const canvas = h('div', { class: 'canvas' });
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'wires');
      canvas.append(svg);
      viewport.append(gridBg, canvas);
      const applyView = () => {
        canvas.style.transform = 'translate(' + pan.x + 'px,' + pan.y + 'px) scale(' + zoom + ')';
        gridBg.style.backgroundSize = 20 * zoom + 'px ' + 20 * zoom + 'px';
        gridBg.style.backgroundPosition = pan.x + 'px ' + pan.y + 'px';
      };
      const ns = svg.namespaceURI;
      const curve = (x, y, u, v) => { const dx = Math.max(40, Math.abs(u - x) / 2); return 'M' + x + ' ' + y + ' C' + (x + dx) + ' ' + y + ' ' + (u - dx) + ' ' + v + ' ' + u + ' ' + v; };
      function wires(draft) {
        svg.replaceChildren();
        const maxX = Math.max(800, ...nodes.map(n => n.x + W + 40)), maxY = Math.max(400, ...nodes.map(n => n.y + H + 40));
        svg.setAttribute('width', maxX); svg.setAttribute('height', maxY);
        // wires spread along the sides of the cards and routed around the cards in their way: no wire on top of another
        const edges = []; for (const t of nodes) for (const id of t.after) if (nodes.some(n => n.id === id)) edges.push([id, t.id]);
        const byId = new Map(nodes.map(n => [n.id, n]));
        const off = G.ports(edges, id => byId.get(id).y, H);
        let lane = 0;
        edges.forEach(([id, tid], i) => {
          const s = byId.get(id), t = byId.get(tid);
          const [dy1, dy2] = off.get(i);
          const x = s.x + W + 6, y = s.y + H / 2 + dy1, u = t.x - 8, v = t.y + H / 2 + dy2;
          const boxes = nodes.filter(n => n.id !== id && n.id !== tid).map(n => [n.x - 4, n.y - 4, n.x + W + 4, n.y + H + 4]);
          const d = G.route(x, y, u, v, boxes, lane);
          if (d.includes('Q')) lane = (lane + 1) % 5;
          const isSel = wire && wire[0] === id && wire[1] === t.id;
          const cls = (isSel ? ' sel' : s.done ? ' done' : '');
          const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); p.setAttribute('class', 'wire' + cls);
          const a = document.createElementNS(ns, 'path'); a.setAttribute('d', 'M' + (u + 1) + ' ' + v + ' l-7 -4 v8 z'); a.setAttribute('class', 'wire-arrow' + cls);
          const hit = document.createElementNS(ns, 'path'); hit.setAttribute('d', d); hit.setAttribute('class', 'wire-hit');
          hit.addEventListener('pointerdown', e => { e.stopPropagation(); wire = [id, t.id]; sel = null; kit.render(); });
          svg.append(p, a, hit);
        });
        if (draft) { const p = document.createElementNS(ns, 'path'); p.setAttribute('d', curve(draft.x, draft.y, draft.u, draft.v)); p.setAttribute('class', 'wire draft'); svg.append(p); }
      }
      wires();
      const toCanvas = e => { const r = viewport.getBoundingClientRect(); return { x: (e.clientX - r.left - pan.x) / zoom, y: (e.clientY - r.top - pan.y) / zoom }; };
      for (const n of nodes) {
        const ready = G.ready(nodes, n);
        const st = stepState(n);
        const outPort = h('span', { class: 'port port-out', title: T('Drag to the next step', 'Glisser vers l’étape suivante') });
        const card = h('div', { class: 'node' + (sel === n.id ? ' sel' : ''), 'data-id': n.id, style: 'left:' + n.x + 'px;top:' + n.y + 'px' },
          h('span', { class: 'port port-in' }), outPort,
          h('div', { class: 'node-h' }, ic(kindIcon(n.kind)), h('span', null, G.labels[n.kind]), h('span', { class: 'n' }, '#' + n.id)),
          h('div', { class: 'node-t', title: n.title }, n.title || G.labels[n.kind]),
          h('div', { class: 'node-f' }, st, reports.has(n.id) ? h('span', { class: 'faint small' }, reports.get(n.id).length + ' ' + T('results', 'résultats')) : null));
        card.addEventListener('pointerdown', e => {
          if (e.button !== 0 || e.target === outPort) return;
          e.stopPropagation();
          const start = { x: e.clientX, y: e.clientY, nx: n.x, ny: n.y };
          let moved = false;
          card.setPointerCapture(e.pointerId);
          card.onpointermove = ev => {
            const dx = (ev.clientX - start.x) / zoom, dy = (ev.clientY - start.y) / zoom;
            if (!moved && Math.hypot(dx, dy) < 4) return;
            moved = true; card.classList.add('dragging');
            n.x = Math.max(0, Math.min(20000, Math.round((start.nx + dx) / 10) * 10)); n.y = Math.max(0, Math.min(20000, Math.round((start.ny + dy) / 10) * 10));
            card.style.left = n.x + 'px'; card.style.top = n.y + 'px'; wires();
          };
          card.onlostpointercapture = () => {
            card.onpointermove = null;
            if (!moved) { sel = n.id; wire = null; kit.render(); return; }
            const dest = { x: n.x, y: n.y }; Object.assign(n, { x: start.nx, y: start.ny });
            change(() => Object.assign(n, dest));
          };
        });
        outPort.addEventListener('pointerdown', e => {
          e.stopPropagation(); e.preventDefault();
          viewport.classList.add('linking');
          outPort.setPointerCapture(e.pointerId);
          const from = { x: n.x + W + 6, y: n.y + H / 2 };
          outPort.onpointermove = ev => { const p = toCanvas(ev); wires({ ...from, u: p.x, v: p.y }); };
          outPort.onlostpointercapture = ev => {
            outPort.onpointermove = null; viewport.classList.remove('linking');
            const target = document.elementsFromPoint(ev.clientX, ev.clientY).map(el => el.closest?.('.node')).find(Boolean);
            const id = target && Number(target.dataset.id);
            if (id && id !== n.id) { const t = nodes.find(x => x.id === id); change(() => { if (!t.after.includes(n.id)) t.after.push(n.id); }); }
            else wires();
          };
        });
        canvas.append(card);
      }
      viewport.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        viewport.focus();
        const start = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
        let moved = false;
        viewport.setPointerCapture(e.pointerId);
        viewport.classList.add('panning');
        viewport.onpointermove = ev => { moved = true; pan.x = start.px + ev.clientX - start.x; pan.y = start.py + ev.clientY - start.y; applyView(); };
        viewport.onlostpointercapture = () => { viewport.onpointermove = null; viewport.classList.remove('panning'); if (!moved && (sel || wire)) { sel = null; wire = null; kit.render(); } };
      });
      viewport.addEventListener('wheel', e => {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          const r = viewport.getBoundingClientRect();
          const mx = e.clientX - r.left, my = e.clientY - r.top;
          const z = Math.min(1.6, Math.max(0.4, zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
          pan.x = mx - (mx - pan.x) * (z / zoom); pan.y = my - (my - pan.y) * (z / zoom); zoom = z;
        } else { pan.x -= e.deltaX; pan.y -= e.deltaY; }
        applyView();
      }, { passive: false });
      viewport.addEventListener('keydown', e => {
        if ((e.key === 'Delete' || e.key === 'Backspace') && wire) { const [a, b] = wire; wire = null; change(() => { const t = nodes.find(x => x.id === b); t.after = t.after.filter(x => x !== a); }); }
        else if ((e.key === 'Delete' || e.key === 'Backspace') && current) remove(current);
      });
      // columns by dependency, cards of a column in the order that crosses least
      const arrange = () => {
        const L = G.layers(nodes.map(n => n.id), nodes.flatMap(t => t.after.map(id => [id, t.id])));
        change(() => { L.order.forEach((col, i) => col.forEach((id, k) => { const n = nodes.find(x => x.id === id); n.x = 30 + i * (W + 70); n.y = 30 + k * (H + 50); })); });
        needFit = true;
      };
      const fit = () => {
        if (!nodes.length) { pan = { x: 24, y: 24 }; zoom = 1; applyView(); return; }
        const r = viewport.getBoundingClientRect();
        const minX = Math.min(...nodes.map(n => n.x)), minY = Math.min(...nodes.map(n => n.y)), maxX = Math.max(...nodes.map(n => n.x + W)), maxY = Math.max(...nodes.map(n => n.y + H));
        zoom = Math.min(1.2, Math.max(0.4, Math.min((r.width - 60) / (maxX - minX || 1), (r.height - 60) / (maxY - minY || 1))));
        pan = { x: (r.width - (maxX - minX) * zoom) / 2 - minX * zoom, y: (r.height - (maxY - minY) * zoom) / 2 - minY * zoom };
        applyView();
      };
      viewport.append(
        h('div', { class: 'flow-hint' }, running ? T('Running ', 'Exécution : ') + (running.title || G.labels[running.kind]) + '…' : notice || T('Drag the dot on the right of a step to the next one. Drag the background to move, Ctrl + wheel to zoom.', 'Glissez le point à droite d’une étape vers la suivante. Glissez le fond pour déplacer, Ctrl + molette pour zoomer.')),
        h('div', { class: 'flow-tools', onpointerdown: e => e.stopPropagation() },
          btn('', () => { zoom = Math.max(0.4, zoom / 1.2); applyView(); }, { icon: 'minus', kind: 'quiet', small: true, title: T('Zoom out', 'Dézoomer') }),
          btn('', fit, { icon: 'search', kind: 'quiet', small: true, title: T('Fit', 'Ajuster') }),
          btn('', arrange, { icon: 'layers', kind: 'quiet', small: true, title: T('Arrange (fewest crossings)', 'Ranger (le moins de croisements)') }),
          btn('', () => { zoom = Math.min(1.6, zoom * 1.2); applyView(); }, { icon: 'plus', kind: 'quiet', small: true, title: T('Zoom in', 'Zoomer') })));
      applyView();
      if (needFit) requestAnimationFrame(() => { if (viewport.isConnected && viewport.getBoundingClientRect().width) { needFit = false; fit(); } });
      function remove(n) { change(() => { nodes = nodes.filter(p => p !== n); for (const p of nodes) p.after = p.after.filter(id => id !== n.id); reports.delete(n.id); sel = nodes[0]?.id ?? null; }); }
      const addStep = kind => change(() => {
        const [n] = G.template([kind]);
        n.id = Math.max(0, ...nodes.map(p => p.id)) + 1;
        const r = viewport.getBoundingClientRect();
        n.x = Math.max(0, Math.round(((r.width || 600) / 2 - pan.x) / zoom - W / 2)); n.y = Math.max(0, Math.round(((r.height || 400) / 2 - pan.y) / zoom - H / 2));
        while (nodes.some(p => Math.abs(p.x - n.x) < W && Math.abs(p.y - n.y) < H)) n.y += H + 20;
        nodes.push(n); sel = n.id;
      });
      const inspector = current ? panel({ title: '#' + current.id + ' · ' + G.labels[current.kind] },
        h('div', { class: 'panel-b stack sm' },
          field(T('Name', 'Nom'), (() => { const i = h('input', { class: 'input', id: 'flow-title', maxlength: 80, value: current.title }); i.addEventListener('change', () => change(() => { current.title = i.value; })); return i; })()),
          current.kind === 'flowCommand' ? field(T('Corral command (repository selected automatically)', 'Commande Corral (dépôt sélectionné automatiquement)'), (()=>{const i=h('input',{class:'input',id:'flow-command',maxlength:500,placeholder:'conform',value:current.command||''});i.addEventListener('change',()=>change(()=>{current.command=i.value;current.done=false;}));return i;})(), T('Example: conform, docs list, release info. See Corral commands for syntax.','Exemples : conform, docs list, release info. Voir les commandes Corral pour la syntaxe.')) : null,
          field(T('Notes, owner, due date', 'Notes, responsable, échéance'), (() => { const ta = h('textarea', { class: 'input', id: 'flow-notes', rows: 4, maxlength: 2000 }); ta.value = current.notes; ta.addEventListener('change', () => change(() => { current.notes = ta.value; })); return ta; })()),
          current.after.length ? h('div', { class: 'stack xs' }, h('span', { class: 'muted small' }, T('After', 'Après')), ...current.after.map(id => h('div', { class: 'row' }, h('span', { class: 'grow ellipsis' }, '#' + id + ' · ' + (nodes.find(x => x.id === id)?.title || '')), btn('', () => change(() => { current.after = current.after.filter(p => p !== id); }), { icon: 'x', kind: 'quiet', small: true, title: T('Remove the link', 'Retirer le lien') })))) : null),
        h('div', { class: 'panel-f' },
          current.kind !== 'task' ? btn(T('Run', 'Lancer'), () => { queue = [current]; notice = ''; next(); }, { icon: 'play', disabled: !G.ready(nodes, current) || current.done || !!running }) : null,
          btn(current.done ? T('Reopen', 'Rouvrir') : T('Mark done', 'Marquer fait'), () => change(() => { current.done = !current.done; }), { disabled: !G.ready(nodes, current) }),
          h('span', { class: 'grow' }),
          btn('', () => remove(current), { icon: 'trash', kind: 'quiet', small: true, title: T('Delete the step', 'Supprimer l’étape') })),
        reports.has(current.id) ? resultRows(reports.get(current.id)) : null)
        : wire ? panel({ title: T('Link', 'Lien') + ' #' + wire[0] + ' → #' + wire[1] }, h('div', { class: 'panel-b' }, btn(T('Remove the link', 'Retirer le lien'), () => { const [a, b] = wire; wire = null; change(() => { const t = nodes.find(x => x.id === b); t.after = t.after.filter(x => x !== a); }); }, { icon: 'trash', kind: 'danger' })))
          : panel({}, empty('flow', T('Select a step', 'Sélectionnez une étape'), T('Its name, notes and links show here.', 'Son nom, ses notes et ses liens s’affichent ici.')));
      const done = nodes.filter(n => n.done).length;
      const listView = panel({title:T('Execution order','Ordre d’exécution'),sub:T('Select a step to edit, execute or inspect it','Sélectionnez une étape pour la modifier, l’exécuter ou inspecter son résultat')},
        nodes.length ? rows(...G.order(nodes).map(n=>row({icon:kindIcon(n.kind),title:n.title||G.labels[n.kind],cls:sel===n.id?'flow-selected':'',onclick:()=>{sel=n.id;wire=null;kit.render();},sub:[stepState(n),n.kind==='flowCommand'?h('code',null,n.command||T('Configure command','Configurer la commande')):null,n.after.length?h('span',{class:'muted small'},T('After ','Après ')+n.after.map(id=>nodes.find(p=>p.id===id)?.title||'#'+id).join(', ')):null],actions:[btn(T('Inspect','Inspecter'),()=>{sel=n.id;wire=null;kit.render();},{small:true})]}))) : empty('flow',T('No steps yet','Aucune étape'),T('Use a template or add a step.','Utilisez un modèle ou ajoutez une étape.')));

      return h('div', { class: 'stack' },
        panel({title:T('Automation workspace','Espace d’automatisation'),actions:[btn(T('Corral commands','Commandes Corral'),()=>kit.go('commands'),{icon:'list'}),btn(T('Saved scripts','Scripts enregistrés'),()=>kit.go('scripts'),{icon:'script'})]},
          h('div',{class:'panel-b stack sm'},
            h('div',{class:'row'},h('strong',null,done+' / '+nodes.length+' '+T('steps completed','étapes terminées')),h('span',{class:'grow'}),state(running?T('Running','En cours'):T('Idle','Au repos'),running?'run':'off')),
            h('progress',{class:'ops-progress',max:Math.max(nodes.length,1),value:done}),
            h('p',{class:'muted small'},T('Checks run in dependency order. Delivery requires confirmation; other write actions and manual tasks require explicit execution; blocked or cancelled steps never unlock dependants. Read-only Corral command steps (conform, release info, docs list/fields, branch list) can run automatically too. Use scripts for fleet-wide sequences.','Les contrôles suivent les dépendances. La livraison exige une confirmation ; les autres écritures et tâches manuelles nécessitent un lancement explicite ; une étape bloquée ou annulée ne débloque pas les suivantes. Les commandes Corral de lecture (conform, release info, docs list/fields, branch list) sont aussi automatisables. Utilisez les scripts pour les séquences multi-dépôts.')),
            h('div',{class:'toolbar'},btn(T('Prepare delivery','Préparer la livraison'),()=>kit.go('releases'),{icon:'tag'}),btn(T('Runner status','État des runners'),()=>{V.ciTab='runners';kit.go('ci');},{icon:'server'}),btn(T('Reset progress','Réinitialiser la progression'),()=>change(()=>{for(const n of nodes)n.done=false;reports.clear();}),{disabled:!!running}),running?btn(T('Stop after current step','Arrêter après cette étape'),()=>{queue=[];notice=T('Stopping after current step','Arrêt après cette étape');kit.render();},{kind:'quiet'}):null))),
        h('div', { class: 'toolbar' },
          menuBtn(Object.entries(G.labels).map(([k, l]) => [l, kindIcon(k), () => addStep(k)]), { label: T('Add a step', 'Ajouter une étape'), icon: 'plus', small: false }),
          menuBtn(Object.entries(presets()).map(([name, kinds]) => [name, 'layers', () => change(() => { nodes = G.template(kinds); sel = nodes[0]?.id ?? null; reports.clear(); })]), { label: T('Templates', 'Modèles'), icon: 'layers', small: false }),
          btn(T('Run automation','Lancer l’automatisation') + (automation.length?' ('+automation.length+')':''),()=>{queue=automation.map(s=>nodes.find(n=>n.id===s.id));notice='';next();},{kind:'primary',icon:'play',disabled:!automation.length||!!running}),
          btn(T('Run the checks', 'Lancer les contrôles') + (plan.length ? ' (' + plan.length + ')' : ''), () => { queue = plan.map(s => nodes.find(n => n.id === s.id)); notice = ''; next(); }, { icon: 'play', disabled: !plan.length || !!running }),
          h('span', { class: 'grow' }),
          state(done + ' / ' + nodes.length + ' ' + T('done', 'faites'), done === nodes.length && nodes.length ? 'ok' : ''),
          state(dirty ? T('Unsaved', 'Non enregistré') : revision ? T('Saved', 'Enregistré') : T('Starter flow', 'Parcours de départ'), dirty ? 'warn' : 'off'),
          btn('', () => { if (!history.length) return; nodes = history.pop(); dirty = true; kit.render(); }, { icon: 'refresh', kind: 'quiet', title: T('Undo', 'Annuler'), disabled: !history.length }),
          btn(T('Discard', 'Abandonner'), () => { dirty = false; revision = undefined; repoId = undefined; request('refresh', {}, 'flows'); }, { kind: 'quiet', disabled: !dirty }),
          btn(T('Save', 'Enregistrer'), () => request('saveFlow', { repo: repoId, revision, nodes }, 'flows'), { kind: 'primary', disabled: !dirty })),
        h('div',{class:'toolbar'},btn(T('Execution list','Liste d’exécution'),()=>{viewMode='list';kit.render();},{kind:viewMode==='list'?'primary':'quiet',icon:'list'}),btn(T('Dependency graph','Graphe de dépendances'),()=>{viewMode='graph';needFit=true;kit.render();},{kind:viewMode==='graph'?'primary':'quiet',icon:'flow'})),
        h('div', { class: 'flow-wrap' }, viewMode==='list'?listView:viewport, inspector));
    }
    return { draw, load, reset, result, error, idle, saved, get dirty() { return dirty; } };
  })();

  // ---- security, project files, tools, integrations ----------------------------------------------------------------------
  function securityScreen() {
    const diag = results.diagnostics;
    const scan = results.scanSecrets;
    return h('div', { class: 'stack' }, errorNote('security'),
      h('div', { class: 'cols' },
        panel({ title: T('Repository health', 'Santé du dépôt'), actions: [action('', 'diagnostics', {}, { icon: 'refresh', kind: 'quiet', small: true, title: T('Run again', 'Relancer') })] }, resultRows(diag) || empty('shield', isBusy('diagnostics') ? T('Checking…', 'Vérification…') : T('Not checked yet', 'Pas encore vérifié'), '')),
        h('div', { class: 'stack' },
          panel({ title: T('Credentials in tracked files', 'Identifiants dans les fichiers suivis'), actions: [action(T('Scan', 'Analyser'), 'scanSecrets', {}, { small: true, icon: 'search' })] }, scan ? resultRows(scan) : h('p', { class: 'muted', style: 'padding:14px;margin:0' }, T('A local scan; findings never show the values.', 'Une analyse locale ; les résultats ne montrent jamais les valeurs.'))),
          panel({ title: T('Protection', 'Protection') }, actionRows([['shield', T('Default branch protection', 'Protection de la branche par défaut'), T('Review, then apply the rules of the forge.', 'Relire, puis appliquer les règles de la forge.'), 'branchProtection'], ['tag', T('Release branches and tags', 'Branches et tags de version'), T('Reviews on release branches, protected tags.', 'Relecture des branches de version, tags protégés.'), 'releaseProtection']]),
            // plugins of the slot security: more checks and settings of the forge, in the same card
            ...kit.slotActions('security', { repo: repoName() }).map(a => row({ icon: 'shield', title: a.label, sub: [kit.pluginBadge(a.title)], actions: [btn(T('Run', 'Lancer'), a.run, { small: true, kind: 'plugin' })] }))))),
      ['diagnostics', 'scanSecrets'].includes(lastResults('security')?.type) ? null : outputPanel('security'));
  }

  const CONFIG_SUMMARY = (kind, d) => {
    if (!d) return '';
    switch (kind) {
      case 'policy': return (d.github ? T('GitHub roles', 'Rôles GitHub') : d.default || 'read') + ' · ' + (d.approvals?.required || 0) + ' ' + T('approvals', 'approbations');
      case 'work': return T('Branch types: ', 'Types de branche : ') + d.types.join(', ');
      case 'ai': return Object.entries(d.selected || {}).map(([k, v]) => k + ' / ' + v).join(', ');
      case 'ecosystems': return Object.keys(d).join(', ');
      case 'licenses': return d.deny.length + ' ' + T('denied', 'refusées') + ' · ' + d.review.length + ' ' + T('to review', 'à revoir');
      case 'release': return T('Release kind: ', 'Type de version : ') + d.kind;
      case 'product': return [d.version, (d.tasks || []).join(', ')].filter(Boolean).join(' · ');
      case 'plugins': return d.enabled + ' ' + T('plugins enabled', 'plugins activés') + (d.total > d.enabled ? ' · ' + (d.total - d.enabled) + ' ' + T('disabled', 'désactivés') : '') + T(' · written by Corral', ' · écrit par Corral');
      default: return d.plugin ? T('Kept by the plugin ', 'Tenu par le plugin ') + d.plugin : '';
    }
  };
  const ABOUT = {
    policy: T('Who may run what, for the whole fleet (roles, closed commands, approvals).', 'Qui peut faire quoi, pour toute la flotte (rôles, commandes fermées, approbations).'),
    work: T('Branch types, labels and reviewers of the work.', 'Types de branche, libellés et relecteurs du travail.'),
    licenses: T('Licences allowed, to review or denied in the dependencies.', 'Licences autorisées, à revoir ou refusées dans les dépendances.'),
    ecosystems: T('Languages Corral does not know, declared as data.', 'Langages que Corral ne connaît pas, déclarés en données.'),
    ai: T('Models of the assistant, by provider.', 'Modèles de l’assistant, par fournisseur.'),
    product: T('Product sheet: name, description, version, owners, tasks.', 'Fiche produit : nom, description, version, responsables, tâches.'),
    release: T('Kind of the repository and its publishing registry.', 'Type du dépôt et son registre de publication.'),
  };
  /** The keys a file lacks, each with its explanation beside; optional keys are left empty (and skipped) unless filled. */
  async function fillKeys(scopeDir, file, keys) {
    const text = v => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
    const r = await ask({
      title: T('Complete ', 'Compléter ') + file,
      text: T('Proposed values change nothing until you change them. Empty an optional key to leave it out.', 'Les valeurs proposées ne changent rien tant que vous ne les modifiez pas. Videz une clé facultative pour la laisser de côté.'),
      confirm: T('Add the keys', 'Ajouter les clés'), wide: true,
      fields: keys.map((k, i) => {
        const id = 'k' + i;
        const label = (k.entry ? k.entry + '.' : '') + k.key + (k.optional ? T(' (optional)', ' (facultatif)') : '');
        if (k.type === 'enum') return { id, label, hint: k.doc, type: 'select', options: [...(k.optional ? [{ value: '', label: '·' }] : []), ...k.options], value: k.optional ? '' : k.value };
        if (k.type === 'boolean') return { id, label, hint: k.doc, type: 'select', options: [...(k.optional ? [{ value: '', label: '·' }] : []), 'false', 'true'], value: k.optional ? '' : String(k.value) };
        if (k.type === 'object' || (k.type === 'list' && k.value && k.value.length > 3)) return { id, label, hint: k.doc, type: 'textarea', mono: true, rows: Math.min(8, text(k.value).split('\n').length + 1), value: k.optional ? '' : text(k.value), placeholder: text(k.value) };
        if (k.type === 'list') return { id, label, hint: k.doc + T(' Comma-separated.', ' Séparés par des virgules.'), value: k.optional ? '' : (k.value || []).join(', '), placeholder: (k.value || []).join(', ') };
        return { id, label, hint: k.doc, value: k.optional ? '' : text(k.value ?? ''), placeholder: text(k.value ?? ''), mono: k.type === 'number' };
      }),
    });
    if (!r) return;
    const values = {};
    try {
      keys.forEach((k, i) => {
        const raw = r['k' + i];
        if (k.optional && raw === '') return;
        const name = (k.entry ? k.entry + '.' : '') + k.key;
        if (k.type === 'boolean') values[name] = raw === 'true';
        else if (k.type === 'number') values[name] = Number(raw);
        else if (k.type === 'object') values[name] = JSON.parse(raw || '{}');
        else if (k.type === 'list') values[name] = raw.trim().startsWith('[') ? JSON.parse(raw) : raw.split(',').map(x => x.trim()).filter(Boolean).map(x => (k.key === 'sizes' ? Number(x) : x));
        else values[name] = raw;
      });
    } catch (e) { toast(T('Not valid JSON: ', 'JSON invalide : ') + e.message, 'bad'); return; }
    post('config:fill', { dir: scopeDir, file, values });
  }
  const keysNote = (c, scopeDir) => {
    const need = (c.keys || []).filter(k => !k.optional).length, opt = (c.keys || []).length - need;
    if (!c.keys?.length) return null;
    return [state(need ? need + T(' key(s) missing', ' clé(s) manquante(s)') : opt + T(' optional key(s)', ' clé(s) facultative(s)'), need ? 'warn' : 'off')];
  };
  const fillBtn = (c, scopeDir, file) => (c.keys?.length ? btn(T('Complete', 'Compléter'), () => fillKeys(scopeDir, file, c.keys), { small: true, icon: 'wand', kind: c.keys.some(k => !k.optional) ? 'primary' : '' }) : null);

  function configRow(c, { onEdit, repo }) {
    const st = c.missing ? state(T('optional, absent', 'facultatif, absent'), 'off') : c.issues.length ? state(c.issues.length + ' ' + T('problem(s)', 'problème(s)'), 'bad') : state(T('valid', 'valide'), 'ok');
    const extra = [];
    if (c.kind === 'licenses' && c.data) {
      const out = h('span', { class: 'small' });
      extra.push(h('input', { class: 'input', style: 'width:150px;height:24px', placeholder: 'GPL-3.0', 'aria-label': T('Check a license', 'Vérifier une licence'), oninput: e => { const id = e.target.value.trim(); const hit = ['deny', 'review', 'own'].find(k => c.data[k].some(p => p === id || (p.endsWith('*') && id.startsWith(p.slice(0, -1))))); out.textContent = id ? (hit || T('no rule', 'aucune règle')) : ''; } }), out);
    }
    return row({ icon: 'config', title: c.name, mono: true, sub: [st, ...(keysNote(c) || []), repo && c.scope === 'starter' ? tag(T('rule of this repository only', 'règle propre à ce dépôt')) : null, h('span', { class: 'ellipsis' }, c.issues?.join(' · ') || CONFIG_SUMMARY(c.kind, c.data) || ABOUT[c.kind] || '')], actions: [...extra, c.missing ? null : fillBtn(c, repo ? model.selected : 'starter', c.name), btn(c.missing ? T('Create', 'Créer') : T('Edit', 'Modifier'), onEdit, { small: true })] });
  }
  function filesScreen() {
    const sf = V.starterFiles;
    const starterPanel = panel({ title: T('Starter folder: the whole fleet', 'Dossier de départ : toute la flotte'), sub: T('Read by every repository; they stay in the starter.', 'Lus par tous les dépôts ; ils restent dans le dossier de départ.') },
      !sf ? empty('config', T('Reading…', 'Lecture…'), '') : !sf.dir ? h('p', { class: 'muted', style: 'padding:14px;margin:0' }, T('No starter folder yet (Home).', 'Pas encore de dossier de départ (Accueil).')) : rows(
        ...sf.rows.map(c => configRow(c, { onEdit: () => post('starter:edit', { name: c.name }) })),
        ...sf.extra.map(x => row({ icon: x.file.startsWith('legal') ? 'shield' : 'users', title: x.file, mono: true, sub: [state(x.exists ? T('present', 'présent') : T('optional, absent', 'facultatif, absent'), x.exists ? 'ok' : 'off'), ...(keysNote(x) || []), h('span', null, x.file.startsWith('legal') ? T('Legal entity: holder of the licences, legal drafts.', 'Entité juridique : titulaire des licences, projets juridiques.') : T('The organization: its name and description.', 'L’organisation : son nom et sa description.'))], actions: [x.exists ? fillBtn(x, 'starter', x.file) : null, btn(x.exists ? T('Edit', 'Modifier') : T('Create', 'Créer'), () => post('starter:open', { file: x.file }), { small: true })] }))));
    if (!model.selected) return h('div', { class: 'stack' }, starterPanel, note(T('Choose a repository above to see its own files.', 'Choisissez un dépôt en haut pour voir ses propres fichiers.')));
    const configs = model.configs || [];
    const repoName = repositories().find(r => r.id === model.selected)?.name || '';
    return h('div', { class: 'stack' }, errorNote('files'),
      h('div', { class: 'cols' },
        h('div', { class: 'stack' },
          panel({ title: T('This repository: ', 'Ce dépôt : ') + repoName, sub: T('Versioned with its code.', 'Versionnés avec son code.'), actions: [action('', 'refresh', {}, { icon: 'refresh', kind: 'quiet', small: true, title: T('Check again', 'Vérifier à nouveau') })] },
            configs.length ? rows(...configs.map(c => configRow(c, { repo: true, onEdit: () => request('configEdit', { name: c.name, create: c.missing }) }))) : empty('config', T('Reading…', 'Lecture…'), '')),
          h('div', { class: 'toolbar' }, action(T('Starter files of the repository', 'Fichiers de base du dépôt'), 'projectStarter', {}, { icon: 'wand' }), action(T('Open a project file', 'Ouvrir un fichier du projet'), 'openConfig', {}, { icon: 'edit' }), action(T('Inventory', 'Inventaire'), 'inventory', {}, { icon: 'layers' }))),
        starterPanel),
      outputPanel('files'));
  }

  const projectsScreen = () => h('div', { class: 'stack' }, errorNote('projects'),
    kit.slotButtons('repo.tools', { repo: repoName() }).length ? h('div', { class: 'toolbar' }, h('span', { class: 'muted small' }, T('Plugins: ', 'Plugins : ')), ...kit.slotButtons('repo.tools', { repo: repoName() })) : null,
    h('div', { class: 'cols even' },
      panel({ title: T('Get a repository', 'Récupérer un dépôt') }, actionRows([['clone', T('Clone a repository', 'Cloner un dépôt'), T('From a URL, into a folder you choose.', 'Depuis une URL, dans le dossier de votre choix.'), 'clone'], ['search', T('Find repositories on GitHub', 'Trouver des dépôts sur GitHub'), T('Through GitHub CLI.', 'Via GitHub CLI.'), 'remoteProjects'], ['import', T('Import a repos.txt', 'Importer un repos.txt'), T('Register clones listed elsewhere.', 'Enregistrer des clones listés ailleurs.'), 'importRepos'], ['history', T('Restore a Git bundle', 'Restaurer un bundle Git'), T('Into a new copy or a bare mirror.', 'Dans une nouvelle copie ou un miroir nu.'), 'restoreBackup']])),
      panel({ title: T('Start a repository', 'Démarrer un dépôt') }, actionRows([['plus', T('Initialize a local project', 'Initialiser un projet local'), 'git init, ' + T('then the starter files.', 'puis les fichiers de départ.'), 'initializeProject'], ['upload', T('Create a private repository', 'Créer un dépôt privé'), T('On GitHub (the fleet screen does it on any forge).', 'Sur GitHub (l’écran Dépôts le fait sur toute forge).'), 'createRemoteProject'], ['wand', T('Add the starter files', 'Ajouter les fichiers de départ'), T('Preview before writing.', 'Aperçu avant écriture.'), 'projectStarter'], ['layers', T('Inventory of the project files', 'Inventaire des fichiers du projet'), T('Corral files and their state.', 'Les fichiers Corral et leur état.'), 'inventory']]))),
    outputPanel('projects'));

  const settingsScreen = () => h('div', { class: 'stack' }, errorNote('settings'),
    h('div', { class: 'cols even' },
      panel({ title: T('Forge', 'Forge') }, actionRows([['key', T('Store a forge token', 'Enregistrer un jeton de forge'), T('For the origin of this repository, in VS Code secret storage.', 'Pour l’origine de ce dépôt, dans le stockage secret de VS Code.'), 'forgeToken'], ['server', T('Forge administration', 'Administration de la forge'), T('Description, labels, collaborators.', 'Description, libellés, collaborateurs.'), 'forgeAdmin'], ['users', T('Teams and rulesets', 'Équipes et règles'), 'GitHub', 'collaboration'], ['edit', T('Edit rules and team access', 'Modifier les règles et accès'), 'GitHub', 'editGithubRules']])),
      panel({ title: T('Backups and journal', 'Sauvegardes et journal') }, actionRows([['download', T('Back up the Git history', 'Sauvegarder l’historique Git'), T('A verified bundle.', 'Un bundle vérifié.'), 'backup'], ['history', T('Recent activity', 'Activité récente'), T('Without messages, paths or values.', 'Sans messages, chemins ni valeurs.'), 'activity'], ['import', T('Import a legacy audit', 'Importer un ancien audit'), T('The hash chain is verified.', 'La chaîne d’empreintes est vérifiée.'), 'importAudit'], ['upload', T('Send the audit journal', 'Envoyer le journal d’audit'), 'corral.auditEndpoint', 'publishAudit']])),
      panel({ title: T('Settings', 'Réglages') }, actionRows([['config', T('Corral settings in VS Code', 'Réglages Corral dans VS Code'), '@ext:Flipova.corral', 'settings'], ['import', T('Import settings from a corral.env', 'Importer des réglages depuis un corral.env'), T('Without credentials.', 'Sans identifiants.'), 'importSettings']]))),
    outputPanel('settings'));

  const DRAW = { source: sourceScreen, branches: branchesScreen, prs: prsScreen, issues: issuesScreen, ci: ciScreen, releases: releasesScreen, docs: docsScreen, flows: () => flows.draw(), security: securityScreen, files: filesScreen, projects: projectsScreen, settings: settingsScreen };
  function draw(id) {
    screen = id;
    if (!model.selected && id === 'docs') return h('div', { class: 'stack' }, note(T('Choose a repository above for its documents. The templates and the brand of the assets pack are for the whole organization:', 'Choisissez un dépôt en haut pour ses documents. Les modèles et la charte du pack d’assets valent pour toute l’organisation :'), 'info', btn(T('Style of Corral', 'Style de Corral'), () => kit.go('style'), { small: true, icon: 'palette' })), noRepo(), packView());
    if (!model.selected && id !== 'projects' && id !== 'files') return noRepo();
    return DRAW[id]();
  }
  function badge(id) {
    if (id === 'source') return model.state?.files.length || 0;
    if (id === 'files') return (model.configs || []).filter(c => c.issues?.length).length;
    if (id === 'docs') return V.docs ? V.docs.data.versions.at(-1)?.docs.filter(d => d.left).length || 0 : 0;
    return 0;
  }
  function start() {
    request('ready', {}, 'init');
    if (kit.saved?.selected) setTimeout(() => { if (!model.selected && repositories().some(r => r.id === kit.saved.selected)) select(kit.saved.selected); }, 600);
  }
  return {
    start, enter, draw, receive, select, selected, repositories, openByName, badge,
    refresh: () => { request('refresh'); if (screen) enter(screen); },
    busy: () => pending.length > 0,
    persist: () => ({ selected: model.selected }),
  };
};
