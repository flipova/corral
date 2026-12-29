'use strict';
const vscode = require('./core/ui.cjs'); // vscode, whose windows go to the phone when the work comes from it
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { createGit } = require('./core/git.cjs');
const githubCli = require('./core/github-cli.cjs');
const config = require('./core/config.cjs');
const {studio} = require('./core/studio.cjs');
const project = require('./core/project.cjs');
const migration = require('./core/migration.cjs');
const remote = require('./core/remote.cjs');
const vault = require('./core/vault.cjs');
const { scanTrackedFiles } = require('./core/security.cjs');
const { buildSitePlan, reference: docReference } = require('./core/docs-site.cjs');
const { checkPolicies } = require('./core/policy.cjs');
const { runnerService, observe, localLabels, unitPattern } = require('./core/runner-monitor.cjs');
const { createAudit, auditLocation, parseLegacyAudit } = require('./core/audit.cjs');
const { editableRuleset, updateRuleset } = require('./core/governance.cjs');
const { githubProtection, protectGithubChannels, runnerRouting, routingValue, githubRunnerChange, runnerLabels } = require('./core/infrastructure.cjs');
const { confirmApprovals } = require('./core/approvals.cjs');
const { configureForgejoRunner, installRunner, runnerCommands, runnerPlatform } = require('./core/runner-install.cjs');
const { TARGETS, translationPlan, generateTranslations } = require('./core/translate.cjs');
const { createHost } = require('./host.cjs');
const { createSidebar } = require('./sidebar.cjs');
const { createMobile } = require('./core/mobile.cjs');
const { createSyncer } = require('./core/syncer.cjs');
function activate(context) {
  let panel, host, mobile, syncer, pendingScreen;
  const auditFor = root => createAudit(path.join(context.globalStorageUri.fsPath, 'audit',
    crypto.createHash('sha256').update(root).digest('hex')));
  const cfg = () => vscode.workspace.getConfiguration('corral');
  const ghPath = () => githubCli.executable(cfg().get('githubCliPath'));
  const git = () => createGit({ git: cfg().get('gitPath'), gh: ghPath() });
  let engine = git();
  let repositories = new Map(), busy = false;
  const legacyQueue = require('./core/queue.cjs').createQueue();
  const selections = new WeakMap();
  async function discover() {
    const roots = (vscode.workspace.workspaceFolders || []).filter(f => f.uri.scheme === 'file').map(f => f.uri.fsPath);
    const extra = cfg().get('workspaceRoot'); if (extra) roots.push(extra);
    const next = new Map();
    for (const root of roots) {
      const candidates = [root];
      try { for (const entry of await fs.readdir(root, { withFileTypes: true })) if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') candidates.push(path.join(root, entry.name)); } catch {}
      for (const dir of candidates) {
        try { await fs.stat(path.join(dir, '.git')); const real = await fs.realpath(dir); next.set(real, { id: real, name: path.basename(real) }); } catch {}
      }
    }
    // the clones of repos.txt, even when their folders are not open in VS Code
    const where = host?.where();
    if (where) {
      const text = await fs.readFile(where.repos, 'utf8').catch(() => '');
      for (const r of require('./core/starter.cjs').repos(text)) {
        const dir = path.join(where.workspace, r.name);
        try { await fs.stat(path.join(dir, '.git')); const real = await fs.realpath(dir); next.set(real, { id: real, name: r.name }); } catch {}
      }
    }
    // the starter folder is the fleet's own folder: listed apart (first, marked), for its git operations
    let starterEntry = null;
    if (where) {
      const real = await fs.realpath(where.starter).catch(() => where.starter);
      next.delete(real);
      try { await fs.stat(path.join(real, '.git')); starterEntry = [real, { id: real, name: path.basename(real), starter: true }]; } catch {}
    }
    repositories = new Map([...(starterEntry ? [starterEntry] : []), ...[...next].sort((a, b) => a[1].name.localeCompare(b[1].name))]);

  }
  const graph = require('./media/graph.js');
  const getFlow = dir => context.workspaceState.get('corral:flow:' + dir, { revision: 0, nodes: null });
  async function send(view, message) { await view.postMessage(message); }
  async function refresh(view) {
    await discover();
    const plain = [...repositories.values()].filter(r => !r.starter);
    const previous = selections.get(view) ?? (plain.length === 1 ? plain[0].id : '');
    const selected = repositories.has(previous) ? previous : '';
    selections.set(view, selected);
    let state = null, error = '';
    if (selected) try { state = await engine.status(selected); } catch (e) { error = e.message; }
    const configs = selected ? await config.scan(selected,'repo',require('./core/lang.cjs').isFr()?'fr':'en') : [];
    await send(view, { type: 'state', configs, repositories: [...repositories.values()], selected, state, error, flow: getFlow(selected) });
  }
  async function writeActivity(root, operation) {
    const key = 'corral:activity';
    const current = context.workspaceState.get(key, []);
    const entry = { root, operation, at: new Date().toISOString() };
    await context.workspaceState.update(key, [entry, ...current].slice(0, 100));
    const origin = await engine.origin(root).then(remote.parseOrigin).catch(() => undefined);
    await auditFor(root).record(origin ? origin.host + '/' + origin.org + '/' + origin.repo : path.basename(root), operation)
      .catch(() => vscode.window.showWarningMessage('Corral could not save this activity to the audit journal.'));
  }
  async function forgeFor(root) {
    const origin = await engine.origin(root);
    const at = remote.parseOrigin(origin);
    if (at.host === 'github.com') return null;
    const fleet = host?.fleet;
    // the same forge and the same token as the fleet: corral.env (CORRAL_HOST, CORRAL_FORGE, CORRAL_TOKEN), else the ones kept by VS Code
    const known = fleet ? await fleet.adapter(at.host, at.org).catch(() => null) : null;
    return remote.connect(origin, {
      types: { ...cfg().get('forgeTypes'), ...(known ? { [at.host]: known.kind } : {}) },
      apiUrl: known?.api || '',
      tokenFor: async () => (known && (await fleet.token(known).catch(() => null))?.token) || context.secrets.get('corral:forge-token:' + at.host),
    });
  }
  async function authorize(root, operation, parameters = [], detail = operation, background = false) {
    const ancestors = [...(vscode.workspace.workspaceFolders || [])
      .filter(folder => folder.uri.scheme === 'file').map(folder => folder.uri.fsPath), cfg().get('workspaceRoot')];
    const roots = [root];
    const starterDir = host?.where()?.starter;
    if (starterDir && !roots.includes(starterDir)) roots.push(starterDir);
    for (const entry of ancestors.filter(Boolean)) {
      const base = await fs.realpath(entry).catch(() => undefined);
      if (!base) continue;
      const relative = path.relative(base, root);
      if (relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) roots.push(base);
    }
    await checkPolicies(roots, operation, {
      identity: async () => {
        const forge = await forgeFor(root);
        return forge ? forge.identity() : engine.githubIdentity(root);
      },
      githubPermission: login => engine.githubPermission(root, login),
      approve: background ? undefined : async (login, policies) => {
        const { host, org, repo } = remote.parseOrigin(await engine.origin(root));
        const forge = await forgeFor(root);
        let bindingKey = await context.secrets.get('corral:approval-binding-key');
        if (!bindingKey) {
          bindingKey = crypto.randomBytes(32).toString('base64');
          await context.secrets.store('corral:approval-binding-key', bindingKey);
        }
        const result = await confirmApprovals({
          api: (route, options) => forge ? forge.approvalApi(route, options) : engine.githubApi(root, route, options),
          state: context.workspaceState,
          claimsDir: path.join(context.globalStorageUri.fsPath, 'used-approvals'),
          origin: host + '/' + org + '/' + repo, login, operation, parameters, policies, detail, bindingKey,
          issueUrl: number => forge ? forge.approvalUrl(number) : 'https://github.com/' + org + '/' + repo + '/issues/' + number,
          confirm: async () => await vscode.window.showWarningMessage(
            'Open an approval issue in ' + host + '/' + org + '/' + repo + '?',
            { modal: true, detail: 'The issue will contain the action and its target. It will be visible to anyone who can read issues in this repository.' }, 'Open issue',
          ) === 'Open issue',
        });
        if (result.approved) return;
        const url = vscode.Uri.parse(result.url);
        if (url.scheme === 'https' && url.authority.toLowerCase() === host.toLowerCase()) await vscode.env.openExternal(url);
        throw Error('Waiting for independent approval. Retry the same operation once the required admins have commented.');
      },
    });
  }
  async function prepareDelivery(dir, progress = () => {}) {
    const current = await engine.status(dir);
    const L = require('./core/lang.cjs').isFr();
    const message = current.files.length ? await vscode.window.showInputBox({
      prompt: L ? 'Message de commit (tous les fichiers modifiés listés seront inclus)' : 'Commit message (all listed changes will be included)',
      value: 'chore: prepare release', ignoreFocusOut: true, validateInput: v => v.trim() ? null : 'Required',
    }) : '';
    if (message === undefined) return null;
    const detail = current.branch + '\n' + current.files.map(f => f.path).join('\n') +
      (L ? '\n\nPublier, ouvrir/réutiliser la PR, attendre les contrôles, fusionner puis supprimer uniquement la branche fusionnée. Aucun tag ni release ne sera publié.' :
        '\n\nPublish, open/reuse PR, wait for checks, merge and remove only the merged branch. No release or tag is published.');
    const go = L ? 'Préparer' : 'Prepare';
    if (await vscode.window.showWarningMessage((L ? 'Préparer la livraison : ' : 'Prepare delivery: ') + path.basename(dir), { modal: true, detail }, go) !== go) return null;
    return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: L ? 'Corral : préparation de livraison' : 'Corral: prepare delivery', cancellable: true }, async (p, token) => {
      const deadline = Date.now() + 90_000;
      const result = await engine.prepareDelivery(dir, {
        message, expected: current, forge: await forgeFor(dir),
        authorize: (op, args) => { if (token.isCancellationRequested) throw Error('Delivery cancelled; work retained.'); return authorize(dir, op, args, op + ' · ' + path.basename(dir)); },
        report: row => { p.report({ message: row.name }); progress(row); },
        wait: async () => { if (token.isCancellationRequested || Date.now() >= deadline) return false; p.report({ message: L ? 'Attente CI / PR…' : 'Waiting for CI / PR…' }); await new Promise(r => setTimeout(r, 5000)); return !token.isCancellationRequested; },
      });
      await writeActivity(dir, 'Delivery preparation: ' + result.detail);
      return result;
    });
  }
  const monitorKey = 'corral:runner-monitors';
  const monitors = () => context.workspaceState.get(monitorKey, {});
  const configuredServices = () => {
    const read = vscode.workspace.getConfiguration('corral').inspect('localRunnerUnits');
    return (read?.globalValue || []).filter(unit => typeof unit === 'string' && unitPattern.test(unit));
  };
  async function runnerIo(dir) {
    const origin = remote.parseOrigin(await engine.origin(dir));
    const forge = await forgeFor(dir);
    const location = origin.host + '/' + origin.org + '/' + origin.repo;
    if (forge?.id === 'gitlab') {
      return {
        origin: location, gitlab: true,
        readRouting: async () => await forge.gitlabSharedRunnerRouting() ? '"shared"' : '["self-hosted"]',
        writeRouting: value => forge.gitlabSharedRunnerRouting(value === '"shared"'),
        readRunners: forge.gitlabProjectRunners,
      };
    }
    const api = (route, options) => engine.githubApi(dir, route, options);
    const set = forge ? null : (name, value) => engine.setGithubVariable(dir, name, value);
    return {
      origin: location,
      readRouting: () => runnerRouting(forge ? forge.routingApi : api, set),
      writeRouting: value => runnerRouting(forge ? forge.routingApi : api, set, value),
      readRunners: async () => {
        if (forge) return forge.runners();
        const inventory = await engine.runnerInventory(dir);
        if (inventory.errors.length) throw Error('Runner inventory incomplete; fallback paused: ' + inventory.errors.join(' · '));
        return inventory.rows;
      },
    };
  }
  async function monitorOnce() {
    if (busy || !vscode.workspace.isTrusted || !Object.keys(monitors()).length) return;
    busy = true;
    try {
      await discover();
      for (const [dir, config] of Object.entries(monitors())) {
        if (!repositories.has(dir) || config.stopped) continue;
        const save = async record => context.workspaceState.update(monitorKey, { ...monitors(), [dir]: record });
        try {
          const io = await runnerIo(dir);
          if (config.origin !== io.origin) {
            await save({ ...config, stopped: 'Repository origin changed.' });
            continue;
          }
          const result = await observe(config, {
            ...io,
            authorize: action => authorize(dir, 'runnerFallback', [action.type, action.value], action.type, true),
            saveState: state => save({ ...config, state, lastError: undefined }),
          });
          if (result.type === 'stop') await save({ ...config, stopped: result.reason });
          if (['switch', 'restore'].includes(result.type)) {
            await writeActivity(dir, result.type === 'switch' ? 'Routed CI to hosted runners' : 'Restored self-hosted runner routing');
          }
        } catch (error) {
          await save({ ...monitors()[dir], lastError: error.message });
        }
      }
    } finally { busy = false; }
  }
  const monitorTimer = setInterval(() => { monitorOnce().catch(() => {}); }, 5 * 60 * 1000);
  monitorTimer.unref();
  context.subscriptions.push({ dispose: () => clearInterval(monitorTimer) });
  /**
   * Writes generated files where they belong, directly (no untitled document to save by hand). A file that changed since
   * the plan, that has unsaved edits in VS Code or uncommitted changes in git is a conflict: overwriting it is asked
   * first (all of them, or only the others). Returns { written, skipped }.
   */
  async function applyGeneratedFiles(root, files, operation) {
    if (operation) await authorize(root, operation, files.map(file => [file.path, file.content]), 'Apply changes to ' + files.map(file => file.path).join(', '));
    const plan = [];
    for (const file of files) {
      const target = await migration.safeDestination(root, file.path);
      const onDisk = await fs.readFile(target, 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (onDisk === file.content) continue;
      const open = vscode.workspace.textDocuments.find(doc => doc.uri.scheme === 'file' && doc.uri.fsPath === target);
      const reasons = [];
      if (file.current !== undefined && onDisk !== file.current) reasons.push(onDisk === null ? 'removed since' : file.current === null ? 'created since' : 'changed since');
      if (open?.isDirty) reasons.push('unsaved edits');
      if (onDisk !== null) {
        const status = await new Promise(resolve => require('node:child_process').execFile(cfg().get('gitPath') || 'git', ['status', '--porcelain', '--', path.relative(root, target)], { cwd: root, windowsHide: true }, (e, out) => resolve(e ? '' : String(out).trim())));
        if (status && !status.startsWith('??')) reasons.push('uncommitted changes');
      }
      plan.push({ file, target, open, reasons });
    }
    const conflicts = plan.filter(p => p.reasons.length);
    let skip = new Set();
    if (conflicts.length) {
      const fr = require('./core/lang.cjs').isFr();
      const all = fr ? 'Tout écraser' : 'Overwrite all', others = fr ? 'Écrire seulement les autres' : 'Write only the others';
      const choice = await vscode.window.showWarningMessage(
        (fr ? conflicts.length + ' fichier(s) ont des modifications locales. Les écraser ?' : conflicts.length + ' file(s) have local changes. Overwrite them?'),
        { modal: true, detail: conflicts.map(c => c.file.path + ' : ' + c.reasons.join(', ')).join('\n') }, all, ...(plan.length > conflicts.length ? [others] : []));
      if (!choice) return { written: [], skipped: plan.map(p => p.file.path) };
      if (choice === others) skip = new Set(conflicts.map(c => c.file.path));
    }
    const written = [];
    for (const p of plan) {
      if (skip.has(p.file.path)) continue;
      if (p.open?.isDirty) await p.open.save().catch(() => {}); // the edits are replaced by the file below, as confirmed
      await fs.mkdir(path.dirname(p.target), { recursive: true });
      const tmp = p.target + '.' + process.pid + '.tmp';
      await fs.writeFile(tmp, p.file.content);
      await fs.rename(tmp, p.target);
      written.push(p.file.path);
    }
    if (written.length) void vscode.window.showInformationMessage((require('./core/lang.cjs').isFr() ? 'Écrit : ' : 'Written: ') + written.join(', '));
    return { written, skipped: [...skip] };
  }
  const boundViews = new Set();
  function pageHtml(view) {
    const nonce = crypto.randomBytes(24).toString('base64');
    const uri = name => view.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', name));
    return '<!doctype html><html lang="'+(require('./core/lang.cjs').isFr()?'fr':'en')+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src '+view.cspSource+' data:; font-src '+view.cspSource+' data:; style-src '+view.cspSource+' \'unsafe-inline\'; script-src \'nonce-'+nonce+'\';"><link rel="stylesheet" href="'+uri('corral.css')+'"></head><body data-mode="'+(['simple','full'].includes(cfg().get('mode'))?cfg().get('mode'):'')+'"><div id="shell"></div>'+['icons.js','i18n.js','graph.js','markdown-it.min.js','vendor/mermaid.min.js','editor.js','pages.js','repo.js','corral.js'].map(f=>'<script nonce="'+nonce+'" src="'+uri(f)+'"></script>').join('')+'</body></html>';
  }
  function bind(view) {
    view.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')] };
    view.html = pageHtml(view);
    boundViews.add(view);
    host.attach(view);
    const saved = vscode.workspace.onDidSaveTextDocument(async doc => {
      const dir = selections.get(view);
      if (!dir || !vscode.workspace.isTrusted || path.dirname(doc.uri.fsPath)!==dir || !config.pattern.test(path.basename(doc.uri.fsPath))) return;
      try { await send(view,{type:'configs',dir,configs:await config.scan(dir,'repo',require('./core/lang.cjs').isFr()?'fr':'en')}); }
      catch (e) { await send(view,{type:'error',message:e.message}); }
    });
    const messages = view.onDidReceiveMessage(async m => {
      if (!m || typeof m.type !== 'string') return;
      const solo = soloPending.get(view);
      if (solo) { soloPending.delete(view); setTimeout(() => send(view, solo), 50); }
      if (m.type.startsWith('sync:')) { try { if (m.type === 'sync:update') await vscode.standalone?.update(); else await syncer.handle(m); } catch (e) { await send(view, { type: 'toast', tone: 'bad', text: e.message }); await send(view, syncer.state()); } return; }
      if (m.type.startsWith('mobile:')) { try { await mobile.handle(view, m); } catch (e) { await send(view, { type: 'toast', tone: 'bad', text: e.message }); } return; }
      if (/^(fleet|watch|env|vault|conform|term|script|guide|gh|starter|open|forge|branch|release|doc|pack|out|config|plugin|ai|skill|connector|look|lang|mode|bots):/.test(m.type)) {
        if (!vscode.workspace.isTrusted) { await send(view, { type: 'toast', tone: 'bad', text: 'Trust this workspace before using Corral.' }); return; }
        if (m.type === 'fleet:refresh' && pendingScreen && view === panel?.webview) { const screen = pendingScreen; pendingScreen = undefined; await send(view, { type: 'navigate', screen }); }
        try { await host.handle(view, m); } catch (e) { await send(view, { type: 'toast', tone: 'bad', text: e.message }); }
        return;
      }
      if (!vscode.workspace.isTrusted) { await send(view,{type:'error',message:'Trust this workspace before using Corral.'}); await send(view,{type:'idle'}); return; }
      // Correlate replies with the originating request, including unsolicited refreshes.
      const reply = (view, message) => view.postMessage({ ...message, requestId: m.requestId });
      // requests of one repository wait their turn; the same request sent twice runs once
      await legacyQueue.run('repo:' + (selections.get(view) || ''), async () => {
      try {
        if (m.type === 'ready' || m.type === 'ghCheck' || m.type === 'ghLogin') {
          engine = git();
          const bin = ghPath();
          const info = await githubCli.check(bin,m.type === 'ghCheck');
          await reply(view,{type:'ghStatus',info});
          if (m.type === 'ghLogin' && info.state !== 'missing') {
            vscode.window.createTerminal({name:'Corral · GitHub',shellPath:bin,
              shellArgs:['auth','login','--hostname','github.com','--web']}).show();
          }
          if (m.type !== 'ready') return;
        }
        if (m.type === 'ghInstall') { await vscode.env.openExternal(vscode.Uri.parse('https://cli.github.com/')); return; }
        if (m.type === 'ready' || m.type === 'refresh') { await refresh(view); return; }
        if (m.type === 'select') { selections.set(view, repositories.has(m.id) ? m.id : ''); await refresh(view); return; }
        if (m.type === 'settings') { await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:Flipova.corral'); return; }
        if (m.type === 'importSettings') {
          const file = (await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Corral environment': ['env'] } }))?.[0];
          if (!file || file.scheme !== 'file') return;
          const entries = migration.readLegacySettings(await fs.readFile(file.fsPath, 'utf8'), file.fsPath);
          if (!entries.length) {
            void vscode.window.showInformationMessage('No supported Corral settings in this file.');
            return;
          }
          const chosen = await vscode.window.showQuickPick(entries.map(entry => ({
            label: entry.host ? 'Forge for ' + entry.host : ({
              workspaceRoot: 'Repository workspace folder', docsAssets: 'Documentation branding pack',
              docsLanguage: 'Documentation language', hostedRunnerLabel: 'Hosted runner label',
              runnerLabels: 'Self-hosted runner labels', auditEndpoint: 'Audit endpoint',
            })[entry.key] || entry.key,
            description: entry.value, entry,
          })), { canPickMany: true, placeHolder: 'Import selected settings into your VS Code user profile' });
          for (const { entry } of chosen || []) {
            const value = entry.host ? { ...cfg().get('forgeTypes'), [entry.host]: entry.value } : entry.value;
            await cfg().update(entry.key, value, vscode.ConfigurationTarget.Global);
          }
          await refresh(view);
          return;
        }
        if (m.type === 'importRepos') {
          const picked = await vscode.window.showOpenDialog({canSelectMany:false,filters:{'Repository list':['txt']}});
          if (!picked?.length) return;
          const file=picked[0].fsPath;
          const names=project.parseRepos(await fs.readFile(file,'utf8'));
          const listDirectory = path.dirname(file);
          const parent = await vscode.window.showOpenDialog({
            defaultUri: vscode.Uri.file(path.dirname(listDirectory)),
            canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
            openLabel: 'Select folder containing repositories',
          });
          if (!parent?.length) return;
          const found=[];
          for(const name of names) {
            const dir=path.join(parent[0].fsPath,name);
            try { await fs.stat(path.join(dir,'.git')); found.push({uri:vscode.Uri.file(dir),name}); } catch {}
          }
          const existing=new Set((vscode.workspace.workspaceFolders||[]).map(f=>f.uri.fsPath));
          const added=found.filter(f=>!existing.has(f.uri.fsPath));
          if (!found.length) void vscode.window.showInformationMessage('No repositories from the list were found in that folder.');
          if(added.length && await vscode.window.showInformationMessage('Add '+added.length+' existing repositories to this workspace?',{modal:true},'Add')==='Add') {
            await (host?.updateFolders ? host.updateFolders('end', 0, ...added) : vscode.workspace.updateWorkspaceFolders((vscode.workspace.workspaceFolders||[]).length,0,...added));
          }
          await refresh(view); return;
        }
        if (m.type === 'remoteProjects' || m.type === 'createRemoteProject') {
          const creating = m.type === 'createRemoteProject';
          const where = await host.fleet.describe().catch(() => ({ kind: 'github', label: 'GitHub', host: 'github.com', org: '' }));
          const cli = where.host === 'github.com';
          const value = await vscode.window.showInputBox({
            prompt: creating ? 'Private repository on ' + where.label + ' (owner/name)' : 'User, group or organization on ' + where.label, value: where.org || '',
            ignoreFocusOut: true,
          });
          if (!value?.trim()) return;
          const name = value.trim();
          if (!creating) {
            await reply(view, { type: 'results', section: 'Projects', data: cli ? await engine.remoteProjects(undefined, name)
              : (await host.fleet.listRepos({ ...where, org: name })).map(r => ({ name: name + '/' + r.name, url: r.url, detail: (r.private ? 'PRIVATE' : 'PUBLIC') + (r.archived ? ' · Archived' : '') })) });
            return;
          }
          if (await vscode.window.showWarningMessage('Create private repository ' + name + ' on ' + where.label + '?',
            { modal: true }, 'Create repository') !== 'Create repository') return;
          const cut = name.lastIndexOf('/');
          if (!cli && cut < 1) throw Error('Enter the repository as owner/name.');
          const url = cli ? await engine.createRemoteProject(undefined, name) : await host.fleet.createRepo({ ...where, org: name.slice(0, cut) }, name.slice(cut + 1), { isPrivate: true, initialize: false });
          await reply(view, { type: 'results', section: 'Projects', data: [{ name, url, detail: 'Private' }] });
          return;
        }
        if (m.type === 'restoreBackup') {
          const source = (await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Git bundle': ['bundle'] } }))?.[0];
          if (!source || source.scheme !== 'file') return;
          const destination = (await vscode.window.showOpenDialog({
            canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: 'Select parent folder',
          }))?.[0];
          if (!destination || destination.scheme !== 'file') return;
          const name = await vscode.window.showInputBox({ prompt: 'Name for the restored folder' });
          if (!name) return;
          const format = await vscode.window.showQuickPick(['Working copy', 'Bare mirror with all refs']);
          if (!format) return;
          if (await vscode.window.showWarningMessage('Restore the bundle into a new folder?', {
            modal: true, detail: 'Corral creates an isolated repository without a push remote.',
          }, 'Restore') !== 'Restore') return;
          const root = await engine.restoreBackup(source.fsPath, destination.fsPath, name, format !== 'Working copy');
          if (format === 'Working copy') await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(root), true);
          else void vscode.window.showInformationMessage('Bare mirror restored in ' + root);
          return;
        }
        if (m.type === 'initializeProject') {
          const folder = (await vscode.window.showOpenDialog({
            canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: 'Select empty project folder',
          }))?.[0];
          if (!folder || folder.scheme !== 'file') return;
          const root = await fs.realpath(folder.fsPath);
          if ((await fs.readdir(root)).length) throw Error('Select an empty folder for a new repository.');
          const nested = await engine.status(root).then(() => true, () => false);
          if (nested) throw Error('This folder is already inside a Git repository.');
          if (await vscode.window.showWarningMessage('Initialize a Git project in ' + root + '?',
            { modal: true }, 'Initialize') !== 'Initialize') return;
          if ((await fs.readdir(root)).length) throw Error('The project folder is no longer empty.');
          await engine.initialize(root);
          const files = await migration.projectStarter(root);
          await applyGeneratedFiles(root, files);
          await (host?.updateFolders ? host.updateFolders('end', 0, { uri: vscode.Uri.file(root) }) : vscode.workspace.updateWorkspaceFolders((vscode.workspace.workspaceFolders || []).length, 0, { uri: vscode.Uri.file(root) }));
          await refresh(view);
          return;
        }
        if (m.type === 'clone') {
          const url = await vscode.window.showInputBox({prompt:'Repository URL',ignoreFocusOut:true});
          if (!url) return;
          const name = await vscode.window.showInputBox({prompt:'Local folder name'});
          if (!name) return;
          const folders = await vscode.window.showOpenDialog({canSelectFolders:true,canSelectFiles:false,canSelectMany:false,openLabel:'Clone here'});
          if (!folders?.length) return;
          await engine.clone(folders[0].fsPath,url,name);
          await vscode.commands.executeCommand('vscode.openFolder',vscode.Uri.file(path.join(folders[0].fsPath,name)),true);
          return;
        }
        const dir = selections.get(view);
        if (m.repoId && m.repoId !== dir) throw Error('Repository selection changed. Retry in the intended repository.');
        if (!dir || !repositories.has(dir)) throw new Error('Choose a repository first.');
        if (await studio(dir,m,context.secrets,message=>reply(view,message))) return;
        if (m.type === 'saveFlow') {
          if (dir !== m.repo || m.revision !== getFlow(dir).revision)
            throw Error('Flow changed in another view. Reload before saving.');
          graph.normalize(m.nodes);
          const flow = { revision: m.revision + 1, nodes: m.nodes };
          await context.workspaceState.update('corral:flow:' + dir, flow);
          await reply(view, { type: 'flowSaved', flow });
          return;
        }
        if (m.type === 'projectStarter') {
          const candidates = await migration.projectStarter(dir);
          if (!candidates.length) {
            void vscode.window.showInformationMessage('This project already has a README, CI contract and Git ignore file.');
            return;
          }
          const chosen = await vscode.window.showQuickPick(candidates.map(file => ({ label: file.path, file })), {
            canPickMany: true, placeHolder: 'Choose starter files to create',
          });
          if (chosen?.length) await applyGeneratedFiles(dir, chosen.map(item => item.file), m.type);
          return;
        }
        if (m.type === 'inventory' || m.type === 'inspectCI') {
          const data=await project[m.type](dir);
          if (m.type === 'inventory') {
            const configs = await config.scan(dir,'repo',require('./core/lang.cjs').isFr()?'fr':'en');
            const files = data.filter(x => !config.pattern.test(x.name)).map(x => ({
              name: x.name, ok: x.exists ? true : x.detail ? false : undefined,
              detail: x.detail || (x.exists ? '' : 'Absent')
            }));
            for (const row of configs) files.push({
              name: row.name, ok: row.missing ? undefined : !row.issues.length,
              detail: row.missing ? 'Optional' : row.issues.join(' · ')
            });
            await reply(view,{type:'results',section:m.type,data:files});
          } else await reply(view,{type:'results',section:m.type,data});
          return;
        }
        if (m.type === 'generateWorkflow') {
          // the forge of the repository first; another one when it moves
          const own = await forgeFor(dir).then(forge => forge?.id || 'github', () => 'github');
          const formats = [{ label: 'GitHub Actions', id: 'github' }, { label: 'GitLab CI', id: 'gitlab' }, { label: 'Gitea Actions', id: 'gitea' }, { label: 'Forgejo Actions (Codeberg)', id: 'forgejo' }];
          const forge = await vscode.window.showQuickPick(formats.map(f => ({ ...f, description: f.id === own ? 'the forge of this repository' : '' })).sort((a, b) => (b.id === own) - (a.id === own)), { placeHolder: 'Workflow format' });
          if (!forge) return;
          let routeRunners = false;
          if (forge.id === 'github') {
            const routing = await vscode.window.showQuickPick(['Keep template runners', 'Use CORRAL_RUNS_ON for Ubuntu jobs'], {
              placeHolder: 'Runner selection in the generated workflow',
            });
            if (!routing) return;
            routeRunners = routing.startsWith('Use ');
            if (routeRunners && await vscode.window.showWarningMessage('Enable configurable runner routing in the generated workflow?', {
              modal: true, detail: 'Self-hosted runners execute repository code. Use isolated runners and restrict untrusted pull request jobs before routing these workflows to them.',
            }, 'Enable routing') !== 'Enable routing') return;
          }
          const files = await migration.workflowPlan(dir, forge.id, { routeRunners });
          const chosen = await vscode.window.showQuickPick(files.map(file => ({
            label: file.path, description: file.state, file,
          picked: true })), { canPickMany: true, placeHolder: 'Choose the generated files to write' });
          const eligible = (chosen || []).map(item => item.file).filter(file => !['current', 'modified', 'unmanaged'].includes(file.state));
          if (eligible.length && await vscode.window.showInformationMessage(
            'Apply ' + eligible.length + ' generated CI files to the workspace?', { modal: true }, 'Apply') === 'Apply') {
            await applyGeneratedFiles(dir, eligible, m.type);
          }
          return;
        }
        if (m.type === 'syncManifests') {
          const tag = await vscode.window.showInputBox({ prompt: 'Version to synchronize in the local manifests', value: project.splitTag(m.tag) ? m.tag : '' });
          if (!tag) return;
          const plan = await migration.manifestPlan(dir, tag.trim());
          const chosen = await vscode.window.showQuickPick(plan.changes.map(change => ({
            label: change.path, description: change.from + ' → ' + change.to, change,
          picked: true })), { canPickMany: true, placeHolder: 'Choose the manifests to bring to this version' });
          if (chosen?.length && await vscode.window.showInformationMessage(
            'Apply the version changes to ' + chosen.length + ' files?', { modal: true }, 'Apply') === 'Apply') {
            await applyGeneratedFiles(dir, chosen.map(item => item.change), m.type);
          }
          const results = plan.changes.map(change => ({ name: change.path, detail: change.from + ' → ' + change.to }));
          results.push(...plan.skipped.map(file => ({ name: file.path, detail: file.reason })));
          await reply(view, { type: 'results', section: 'releases', data: results });
          return;
        }
        if (m.type === 'releaseProtection') {
          const forge = await forgeFor(dir);
          const other = forge && forge.id !== 'github' ? forge : null;
          const api = forge ? forge.repositoryApi : (route, options) => engine.githubApi(dir, route, options);
          const current = await (other ? other.projectProtection() : githubProtection(api));
          const reviews = await vscode.window.showQuickPick(['0', '1', '2', '3', '4', '5', '6'], {
            placeHolder: 'Required approving reviews for protected branches',
          });
          if (reviews === undefined) return;
          if (await vscode.window.showWarningMessage('Add release protection rules to ' + repositories.get(dir).name + '?', {
            modal: true, detail: 'Existing rulesets are preserved. New rules require pull requests on the default and release branches and prevent moving or deleting release tags.',
          }, 'Add rulesets') !== 'Add rulesets') return;
          await authorize(dir, 'protectBranch', ['channels', current.branch, reviews], 'Protect release branches and tags with ' + reviews + ' approving reviews');
          const { created, notes } = other ? await other.protectChannels(current.branch, Number(reviews)) : { created: await protectGithubChannels(api, current.branch, Number(reviews)), notes: [] };
          await reply(view, { type: 'results', section: 'Settings', data: [
            ...created.map(name => ({ name, detail: 'Added' })),
            ...(!created.length ? [{ name: 'Existing rulesets preserved' }] : []),
            ...notes.map(name => ({ name, ok: false })),
          ] });
          return;
        }
        if (m.type === 'editGithubRules') {
          const forge = await forgeFor(dir);
          if (forge && forge.id !== 'github') throw Error('Rulesets and team exceptions are a feature of GitHub. On ' + forge.label + ', use “Release protection” (reviews, branches and tags) and the settings of the repository.');
          const api = forge ? forge.repositoryApi : (route, options) => engine.githubApi(dir, route, options);
          const action = await vscode.window.showQuickPick([
            'Require reviews', 'Add pull request exception for team', 'Remove team exception', 'Set repository team permission',
          ], { placeHolder: 'Manage GitHub repository rules and team access' });
          if (!action) return;
          const chooseTeam = async () => {
            const teams = await api('/teams?per_page=100', { paginate: true });
            return (await vscode.window.showQuickPick(teams.map(team => ({
              label: team.name, description: team.permission, team,
            })), { placeHolder: 'Choose a team with access to this repository' }))?.team;
          };
          if (action === 'Set repository team permission') {
            const team = await chooseTeam();
            if (!team) return;
            const permission = await vscode.window.showQuickPick(['pull', 'triage', 'push', 'maintain', 'admin']);
            if (!permission || await vscode.window.showWarningMessage('Set ' + permission + ' access for ' + team.name + '?', {
              modal: true, detail: 'This replaces the team’s current direct permission to this repository.',
            }, 'Set access') !== 'Set access') return;
            await authorize(dir, 'configureTeam', [team.slug, permission], 'Set ' + permission + ' access for ' + team.name);
            await engine.setGithubTeamPermission(dir, team.slug, permission);
            await writeActivity(dir, 'Changed GitHub team access');
            return;
          }
          const sets = await api('/rulesets?includes_parents=false&per_page=100', { paginate: true });
          const item = await vscode.window.showQuickPick(sets.filter(editableRuleset).map(rule => ({
            label: rule.name, description: rule.enforcement, id: rule.id,
          })), { placeHolder: 'Repository branch ruleset' });
          if (!item) return;
          const rule = await api('/rulesets/' + item.id);
          let change;
          let detail;
          if (action === 'Require reviews') {
            const count = await vscode.window.showQuickPick(['0', '1', '2', '3', '4', '5', '6'], {
              placeHolder: 'Required approving reviews',
            });
            if (count === undefined) return;
            change = { kind: 'reviews', count: Number(count) };
            detail = 'Require ' + count + ' approving reviews on ' + item.label;
          } else {
            const team = await chooseTeam();
            if (!team) return;
            change = { kind: action.startsWith('Add') ? 'add-team-exception' : 'remove-team-exception', team: team.id };
            detail = action + ' ' + team.name + ' on ' + item.label;
          }
          if (await vscode.window.showWarningMessage(detail + '?', { modal: true }, 'Apply') !== 'Apply') return;
          await authorize(dir, change.kind === 'reviews' ? 'configureReviews' : 'configureExceptions',
            [item.id, rule.updated_at, change], detail);
          if (await updateRuleset(api, rule, change)) await writeActivity(dir, 'Updated GitHub repository ruleset');
          return;
        }
        if (m.type === 'branchProtection') {
          const connected = await forgeFor(dir);
          // GitHub Enterprise has the rules of GitHub, read through its own API
          const forge = connected?.id === 'github' ? null : connected;
          const api = connected ? connected.repositoryApi : (route, options) => engine.githubApi(dir, route, options);
          const current = await (forge ? forge.projectProtection() : githubProtection(api));
          await reply(view, { type: 'results', section: 'Settings', data: [
            { name: current.branch, detail: current.rules.join(' · ') || 'No protection rules reported' },
          ] });
          const confirmed = await vscode.window.showWarningMessage('Protect ' + current.branch + ' on ' + repositories.get(dir).name + '?', {
            modal: true, detail: forge?.id === 'gitlab'
              ? 'Disable force pushes. A new rule also limits direct pushes and requires a maintainer to merge.'
              : forge
                ? 'Create a rule that blocks direct pushes and force pushes when no existing rule covers this branch.'
                : 'Add rules that block deletion and force pushes. Existing rulesets stay in effect.',
          }, 'Protect');
          if (confirmed !== 'Protect') return;
          await authorize(dir, 'protectBranch', [current.branch], 'Protect default branch ' + current.branch);
          const result = await (forge ? forge.projectProtection(current.branch) : githubProtection(api, current.branch));
          await reply(view, { type: 'results', section: 'Settings', data: [
            { name: result.branch, detail: result.changed ? 'Protection applied' : 'Protection already in effect' },
          ] });
          return;
        }
        if (m.type === 'runnerMonitoring') {
          const config = monitors()[dir];
          if (config) {
            const disable = await vscode.window.showInformationMessage(
              config.stopped || config.lastError || 'Runner monitoring is enabled for ' + config.origin + '.',
              { modal: true, detail: 'Disabling monitoring leaves the current forge routing in place.' }, 'Disable monitoring');
            if (disable === 'Disable monitoring') {
              const next = { ...monitors() };
              delete next[dir];
              await context.workspaceState.update(monitorKey, next);
            }
            return;
          }
          const io = await runnerIo(dir);
          const preferred = await io.readRouting();
          if (!localLabels(preferred).length) throw Error(io.gitlab ? 'Turn off shared runners in GitLab before enabling this monitor.' : 'Set explicit self-hosted routing for this repository first.');
          const label = io.gitlab ? '' : await vscode.window.showInputBox({ prompt: 'Hosted fallback runner label', value: cfg().get('hostedRunnerLabel') });
          if (label === undefined) return;
          const hosted = io.gitlab ? '"shared"' : routingValue('Hosted', label);
          if (await vscode.window.showWarningMessage('Monitor runner availability for ' + io.origin + '?', {
            modal: true, detail: io.gitlab
              ? 'While this workspace is open, Corral can temporarily enable shared runners after two checks without an online project runner. Jobs must have tags compatible with the shared runners.'
              : 'While this workspace is open, Corral will switch after two consecutive checks and restore the original routing when its runners recover. Only workflows that use CORRAL_RUNS_ON are affected.',
          }, 'Enable monitoring') !== 'Enable monitoring') return;
          await authorize(dir, 'runnerFallback', [io.origin, preferred, hosted], 'Enable runner monitoring', true);
          await context.workspaceState.update(monitorKey, { ...monitors(), [dir]: { origin: io.origin, preferred, hosted } });
          void vscode.window.showInformationMessage('Runner monitoring enabled for this workspace.');
          return;
        }
        if (m.type === 'runnerService') {
          if (process.platform !== 'linux') throw Error('The service control of this button is for systemd (Linux). On this computer, start the runner from the CI runners plugin (Start, in a window of its own).');
          const units = configuredServices();
          const unit = await vscode.window.showQuickPick(units, { placeHolder: 'Runner service from your user settings' });
          if (!unit) {
            if (!units.length) throw Error('Set corral.localRunnerUnits in your VS Code user settings.');
            return;
          }
          const action = await vscode.window.showQuickPick(['status', 'start', 'stop', 'restart']);
          if (!action) return;
          if (action !== 'status') {
            if (await vscode.window.showWarningMessage(action + ' user service ' + unit + '?', {
              modal: true, detail: 'Stopping or restarting a runner may interrupt its current job.',
            }, 'Apply') !== 'Apply') return;
            await authorize(dir, m.type, [unit, action], action + ' user runner service ' + unit);
          }
          const state = await runnerService(units, unit, action);
          await reply(view, { type: 'results', section: 'CI', data: [
            { name: unit, detail: [state.LoadState, state.ActiveState, state.SubState].filter(Boolean).join(' · ') },
          ] });
          return;
        }
        if (m.type === 'runnerAdmin') {
          const forge = await forgeFor(dir);
          const origin = remote.parseOrigin(await engine.origin(dir));
          const api = forge ? forge.repositoryApi : (route, options) => engine.githubApi(dir, route, options);
          const github = !forge || forge.id === 'github';
          const actions = ['Open runner setup in forge'];
          const provider = forge?.id || 'github';
          const providerName = forge?.label || 'GitHub';
          const installAction = 'Install ' + providerName + ' runner on extension host';
          if (['github', 'gitlab', 'gitea', 'forgejo'].includes(provider)) actions.push(installAction);
          actions.push('Generate registration token', ...(github ? ['Add runner labels'] : []), 'Remove runner');
          if (forge?.id === 'gitlab') actions.push('Pause or resume project runner');
          if (forge?.id !== 'gitlab') actions.push('Switch runner routing');
          const action = await vscode.window.showQuickPick(actions, { placeHolder: 'Manage CI runners' });
          if (!action) return;
          if (action === 'Open runner setup in forge') {
            const route = forge?.id === 'gitlab' ? '/-/settings/ci_cd#runners' : '/settings/actions/runners';
            await vscode.env.openExternal(vscode.Uri.parse('https://' + origin.host + '/' + origin.org + '/' + origin.repo + route));
            return;
          }
          if (action === installAction) {
            runnerPlatform(provider, process.platform, process.arch);
            const commands = runnerCommands(provider, origin);
            const parent = (await vscode.window.showOpenDialog({ canSelectFiles: false,
              canSelectFolders: true, canSelectMany: false, openLabel: 'Select parent folder for a new runner' }))?.[0];
            if (!parent || parent.scheme !== 'file') return;
            const location = origin.org + '/' + origin.repo;
            const scope = origin.host + '/' + location;
            if (await vscode.window.showWarningMessage('Install the official ' + providerName + ' runner for ' + scope + '?', {
              modal: true, detail: 'Corral verifies the download and installs it into a new folder. Use a project-scoped token on a trusted runner host. Registration and start are separate steps.',
            }, 'Install and open setup') !== 'Install and open setup') return;
            let forgejoCredentials;
            if (provider === 'forgejo') {
              // Forgejo 15 and later: the runner is created through the API; by hand on an older one or without the right to
              await authorize(dir, m.type, [scope, 'register'], 'Register a Forgejo runner for ' + scope);
              const made = await forge.registerForgejoRunner(require('node:os').hostname().slice(0, 60) || 'corral').catch(() => null);
              if (made?.uuid && made?.token) forgejoCredentials = [made.uuid, made.token];
            }
            if (provider === 'forgejo' && !forgejoCredentials) {
              const mode = await vscode.window.showQuickPick(['Runner UUID and token', 'Legacy registration token'], {
                placeHolder: 'Choose the registration format shown in the Forgejo repository runner settings',
              });
              if (!mode) return;
              if (mode === 'Runner UUID and token') {
                const uuid = await vscode.window.showInputBox({ prompt: 'Forgejo runner UUID', ignoreFocusOut: true,
                  validateInput: value => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value.trim()) ? null : 'Enter a runner UUID.' });
                if (!uuid) return;
                const token = await vscode.window.showInputBox({ prompt: 'Forgejo runner token', password: true, ignoreFocusOut: true,
                  validateInput: value => /^[a-f0-9]{40}$/i.test(value.trim()) ? null : 'Enter a 40-character runner token.' });
                if (!token) return;
                forgejoCredentials = [uuid.trim(), token.trim()];
              }
            }
            await authorize(dir, m.type, [scope, parent.fsPath, 'install'], 'Install ' + providerName + ' runner for ' + scope);
            const installed = await vscode.window.withProgress({
              location: vscode.ProgressLocation.Notification, title: 'Downloading and verifying the official ' + providerName + ' runner',
            }, () => installRunner(parent.fsPath, { forge: provider }));
            if (forgejoCredentials) await configureForgejoRunner(installed, origin, ...forgejoCredentials);
            const terminal = vscode.window.createTerminal({
              name: providerName + ' runner setup', cwd: installed,
              ...(process.platform === 'win32' ? { shellPath: 'cmd.exe', shellArgs: ['/d', '/v:off'] } : {}),
            });
            terminal.show();
            terminal.sendText(forgejoCredentials ? commands.startConfigured : commands.register, !forgejoCredentials);
            await writeActivity(dir, 'Installed official ' + providerName + ' runner');
            if (!forgejoCredentials) {
              void vscode.window.showInformationMessage('After registration, start the runner in the setup terminal with ' + commands.start + '.');
            }
            return;
          }
          if (action === 'Generate registration token') {
            const confirmed = await vscode.window.showWarningMessage('Generate a runner registration token for ' + origin.org + '/' + origin.repo + '?', {
              modal: true, detail: 'The token will be copied to the clipboard. Use it only on a trusted runner host.',
            }, 'Generate and copy');
            if (confirmed !== 'Generate and copy') return;
            await authorize(dir, m.type, [origin.org, origin.repo, 'registration'], 'Generate a runner registration token');
            const registration = forge ? await forge.runnerToken() : (await api('/actions/runners/registration-token', { body: {} }))?.token;
            if (!registration) throw Error('GitHub did not return a registration token.');
            await vscode.env.clipboard.writeText(registration);
            void vscode.window.showInformationMessage('Registration token copied. Follow the runner setup instructions on ' + providerName + '.');
            return;
          }
          if (action === 'Add runner labels' || action === 'Remove runner') {
            const runners = forge ? await forge.runners() : await engine.runners(dir);
            const chosen = await vscode.window.showQuickPick(runners.filter(runner => Number.isSafeInteger(runner.id)).map(runner => ({
              label: runner.name, description: runner.detail, runner,
            })), { placeHolder: 'Select a repository runner' });
            if (!chosen) return;
            const remove = action === 'Remove runner';
            const labels = remove ? '' : await vscode.window.showInputBox({ prompt: 'Labels to add, separated by commas' });
            if (labels === undefined) return;
            const names = remove ? [] : runnerLabels(labels);
            const label = remove ? 'Remove runner' : 'Add labels';
            if (await vscode.window.showWarningMessage(label + ' for ' + chosen.label + '?', {
              modal: true, detail: remove
                ? providerName + ' will unregister this runner from the repository. The local service is managed separately.'
                : 'Existing labels will be preserved.',
            }, label) !== label) return;
            await authorize(dir, remove ? 'removeRunner' : m.type, [chosen.runner.id, names], label + ' for ' + chosen.label);
            if (!github) await forge.removeRunner(chosen.runner.id);
            else await githubRunnerChange(api, chosen.runner.id, remove ? 'remove' : 'add-labels', labels);
            await reply(view, { type: 'results', section: 'CI', data: forge ? await forge.runners() : await engine.runners(dir) });
            return;
          }
          if (action === 'Pause or resume project runner') {
            const runners = await forge.runners();
            const chosen = await vscode.window.showQuickPick(runners.map(runner => ({
              label: runner.name, description: runner.paused ? 'Paused' : runner.status, runner,
            })), { placeHolder: 'Select project runner' });
            if (!chosen) return;
            const paused = !chosen.runner.paused;
            const verb = paused ? 'Pause' : 'Resume';
            if (await vscode.window.showWarningMessage(verb + ' runner ' + chosen.label + '?', { modal: true }, verb) !== verb) return;
            await authorize(dir, m.type, [chosen.runner.id, paused], verb + ' runner ' + chosen.label);
            await forge.setGitlabRunnerPaused(chosen.runner.id, paused);
            await reply(view, { type: 'results', section: 'CI', data: await forge.runners() });
            return;
          }
          const getOrSet = (value) => runnerRouting(forge ? forge.routingApi : api,
            forge ? null : (name, value) => engine.setGithubVariable(dir, name, value), value);
          const current = await getOrSet();
          const mode = await vscode.window.showQuickPick(['Hosted', 'Self-hosted'], {
            placeHolder: 'Runner mode · current: ' + (current || 'forge default'),
          });
          if (!mode) return;
          const labels = mode === 'Self-hosted' ? await vscode.window.showInputBox({
            prompt: 'Required runner labels, separated by commas', value: cfg().get('runnerLabels'),
          }) : await vscode.window.showInputBox({ prompt: 'Hosted runner label', value: forge ? '' : cfg().get('hostedRunnerLabel') });
          if (labels === undefined) return;
          const value = routingValue(mode, labels);
          if (await vscode.window.showWarningMessage('Route compatible CI jobs to ' + mode.toLowerCase() + ' runners?', {
            modal: true, detail: 'Only workflows configured with CORRAL_RUNS_ON use this variable.',
          }, 'Switch') !== 'Switch') return;
          await authorize(dir, 'runnerRouting', [value], 'Set runner routing to ' + value);
          await getOrSet(value);
          const configured = monitors();
          if (configured[dir]) {
            delete configured[dir];
            await context.workspaceState.update(monitorKey, configured);
          }
          await reply(view, { type: 'results', section: 'CI', data: [{ name: 'CORRAL_RUNS_ON', detail: value }] });
          return;
        }
        if (m.type === 'runners') {
          const forge = await forgeFor(dir);
          const inventory = forge ? await forge.runners().then(rows => ({rows, errors: []}), e => ({rows: [], errors: [e.message]})) : await engine.runnerInventory(dir);
          const routing = await runnerIo(dir).then(io => io.readRouting()).then(value => ({value}), e => ({error:e.message}));
          const monitoring = monitors()[dir];
          const services = configuredServices();
          const serviceRows = await Promise.all(services.map(async name => {
            try { const r = await runnerService(services, name, 'status'); return { name, detail: [r.LoadState,r.ActiveState,r.SubState].filter(Boolean).join(' · ') }; }
            catch(e) { return {name, detail:e.message, ok:false}; }
          }));
          await reply(view, { type: 'results', section: 'runners', data: inventory.rows, runnerOverview: { provider: forge?.label || 'GitHub', errors: inventory.errors, routing, monitoring: monitoring ? { stopped:monitoring.stopped, lastError:monitoring.lastError, preferred:monitoring.preferred, hosted:monitoring.hosted } : null, platform:process.platform, services:serviceRows } });
          return;
        }
        if (m.type === 'flowCommand') {
          const data = await host.runFlowCommand(dir, m.command);
          await reply(view, {type:'results',section:'flowCommand',data});
          return;
        }
        if (m.type === 'prepareDelivery') {
          const rows = [];
          try {
            const result = await prepareDelivery(dir, row => rows.push(row));
            await reply(view, { type: 'results', section: 'delivery', data: [...rows, result ? {name:result.ready?'Ready for release':'Waiting / blocked',ok:result.ready,detail:result.detail,url:result.url} : {name:'Cancelled',ok:false}] });
          } catch (e) {
            await reply(view, { type:'results', section:'delivery', data:[...rows, {name:'Delivery stopped',ok:false,detail:e.message}] });
          } finally { await refresh(view); }
          return;
        }
        if (m.type === 'runTask') {
          const tasks = [];
          for (const task of await vscode.tasks.fetchTasks()) {
            if (typeof task.scope !== 'object' || task.scope.uri.scheme !== 'file') continue;
            const taskRoot = await fs.realpath(task.scope.uri.fsPath).catch(() => undefined);
            if (taskRoot === dir) tasks.push({ label: task.name, description: task.source, task });
          }
          if (!tasks.length) {
            void vscode.window.showInformationMessage('No VS Code tasks are available for this repository. Open it as a workspace folder to use its tasks.');
            return;
          }
          const choice = await vscode.window.showQuickPick(tasks, { placeHolder: 'Run a task in ' + repositories.get(dir).name });
          if (choice) { await authorize(dir, m.type, [choice.task.name, choice.task.source], 'Run task ' + choice.task.name); await vscode.tasks.executeTask(choice.task); }
          return;
        }
        if (m.type === 'editCI') {
          const file = await project.inside(dir, 'ci/ci.yml');
          await vscode.window.showTextDocument(vscode.Uri.file(file));
          return;
        }
        if (m.type === 'openScm') {
          await vscode.commands.executeCommand('workbench.view.scm');
          return;
        }
        if (m.type === 'calculateVersion') {
          const version = await vscode.window.showInputBox({ prompt: 'Current SemVer version' });
          if (!version) return;
          const bump = await vscode.window.showQuickPick(['patch', 'minor', 'major', 'promote'], { placeHolder: 'Version increment' });
          if (!bump) return;
          const stage = await vscode.window.showQuickPick(['alpha', 'beta', 'rc', 'stable'], { placeHolder: 'Release channel' });
          if (!stage) return;
          const tag = 'v' + project.nextVersion(version, bump, stage);
          await reply(view, { type: 'results', section: 'releases', data: [{ name: tag }] });
          return;
        }
        if (m.type === 'openConfig') {
          const entries=(await project.inventory(dir)).filter(x=>x.exists);
          const chosen=await vscode.window.showQuickPick(entries.map(x=>x.name),{placeHolder:'Open existing project file'});
          if(chosen) await vscode.window.showTextDocument(vscode.Uri.file(await project.inside(dir,chosen)));
          return;
        }
        if (m.type === 'translateDocs') {
          const root = vscode.Uri.file(dir);
          const documents = await vscode.workspace.findFiles(new vscode.RelativePattern(root, '**/*.md'),
            '**/{node_modules,.git,dist,build,website}/**', 500);
          const names = documents.map(uri => path.relative(dir, uri.fsPath).split(path.sep).join('/'))
            .filter(name => docReference.test(path.posix.basename(name)));
          const sources = await vscode.window.showQuickPick(names.sort(), { canPickMany: true, placeHolder: 'Public Corral documents to translate' });
          if (!sources?.length) return;
          const language = cfg().get('docsLanguage') || 'fr';
          const source = await vscode.window.showQuickPick([...new Set([language, ...Object.keys(TARGETS)])]
            .filter(code => Object.hasOwn(TARGETS, code)), { placeHolder: 'Source language' });
          if (!source) return;
          const target = await vscode.window.showQuickPick(Object.keys(TARGETS).filter(code => code !== source), { placeHolder: 'Target language' });
          if (!target) return;
          const plan = await translationPlan(dir, sources, source, target);
          if (!plan.items.length) { void vscode.window.showInformationMessage('The translation cache is up to date.'); return; }
          const apiKey = await vscode.window.showInputBox({ prompt: 'DeepL API key', password: true, ignoreFocusOut: true });
          if (!apiKey) return;
          if (await vscode.window.showWarningMessage('Send ' + plan.items.length + ' public text segments to DeepL?', {
            modal: true, detail: 'Only selected public document text missing from the cache is sent. The translation request may incur charges.',
          }, 'Translate') !== 'Translate') return;
          await authorize(dir, m.type, [source, target, sources, plan.items.map(item => item.key)], 'Translate public documentation with DeepL');
          const file = await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification, title: 'Translating public Corral documents',
          }, () => generateTranslations(plan, apiKey));
          await applyGeneratedFiles(dir, [file]);
          return;
        }
        if (m.type === 'generateDocsSite') {
          const engineId = await vscode.window.showQuickPick(['docusaurus', 'mkdocs', 'vitepress', 'mdbook', 'sphinx'], {
            placeHolder: 'Documentation site engine',
          });
          if (!engineId) return;
          const root = vscode.Uri.file(dir);
          const documents = await vscode.workspace.findFiles(new vscode.RelativePattern(root, '**/*.md'),
            '**/{node_modules,.git,dist,build,website}/**', 500);
          const choices = documents.map(uri => path.relative(dir, uri.fsPath).split(path.sep).join('/'))
            .filter(name => docReference.test(path.posix.basename(name)));
          if (!choices.length) throw Error('No versioned Corral Markdown documents were found.');
          const sources = await vscode.window.showQuickPick(choices.sort(), {
            canPickMany: true, placeHolder: 'Select one version per public document',
          });
          if (!sources?.length) return;
          const repository = remote.parseOrigin(await engine.origin(dir));
          repository.url = 'https://' + repository.host + '/' + repository.org + '/' + repository.repo;
          // where each forge serves the site of a repository; elsewhere (a self-hosted one), its address is asked for
          const PAGES = { 'github.com': 'github.io', 'gitlab.com': 'gitlab.io', 'codeberg.org': 'codeberg.page' };
          const [space, ...groups] = repository.org.split('/');
          const zone = PAGES[repository.host];
          const pages = zone && 'https://' + space + '.' + zone + '/' + [...groups, ...(repository.repo === space + '.' + zone ? [] : [repository.repo])].map(part => part + '/').join('');
          const siteUrl = await vscode.window.showInputBox({ prompt: 'Public documentation site URL', value: pages });
          if (!siteUrl) return;
          const configured = cfg().get('docsLanguage') || 'fr';
          const language = await vscode.window.showQuickPick([...new Set([configured, 'fr', 'en'])], { placeHolder: 'Source language' });
          if (!language) return;
          const caches = await fs.readdir(path.join(dir, 'documentation', 'i18n')).catch(() => []);
          const available = caches.filter(name => /^[a-z]{2}(?:-[a-zA-Z]{2,4})?[.]json$/.test(name))
            .map(name => name.slice(0, -5)).filter(code => code !== language);
          const translations = available.length && ['docusaurus', 'mkdocs', 'vitepress'].includes(engineId)
            ? await vscode.window.showQuickPick(available, { canPickMany: true, placeHolder: 'Include translations from existing caches' }) : [];
          if (translations === undefined) return;
          const plan = await buildSitePlan(dir, {
            sources, engineId, repository, language, siteUrl, translations, brandingRoot: cfg().get('docsAssets'),
          });
          const chosen = plan.changes.length ? await vscode.window.showQuickPick(plan.changes.map(file => ({
            label: file.path, description: file.current === null ? 'New file' : 'Update generated file', file, picked: true,
          })), { canPickMany: true, placeHolder: 'Review the files to generate' }) : [];
          if (chosen?.length && await vscode.window.showInformationMessage(
            'Generate ' + chosen.length + ' public documentation files?', { modal: true }, 'Generate') === 'Generate') {
            await applyGeneratedFiles(dir, chosen.map(item => item.file), m.type);
          }
          await reply(view, { type: 'results', section: 'Docs', data: [
            ...plan.untranslated,
            ...plan.preserved.map(name => ({ name, detail: 'Existing file preserved' })),
            ...plan.links.map(link => ({ name: link.page, detail: 'Unresolved link: ' + link.target })),
          ] });
          return;
        }
        if (m.type === 'docs' || m.type === 'exportDocs') {
          const files = await vscode.workspace.findFiles(new vscode.RelativePattern(vscode.Uri.file(dir), '**/*.{md,mdx}'), '**/{node_modules,.git,dist,build}/**', 150);
          const choice = await vscode.window.showQuickPick(files.map(uri => ({ label: path.relative(dir, uri.fsPath), uri })), { placeHolder: 'Open documentation' });
          if (!choice) return;
          if (m.type === 'docs') {
            await vscode.window.showTextDocument(choice.uri);
            return;
          }
          const audience = await vscode.window.showQuickPick(['public', 'team', 'internal', 'audit'], { placeHolder: 'Export audience' });
          if (!audience) return;
          const content = await migration.exportDocument(dir, choice.label, audience);
          const preview = await vscode.workspace.openTextDocument({ language: 'markdown', content });
          await vscode.window.showTextDocument(preview, { preview: false });
          return;
        }
        if (m.type === 'scanSecrets') {
          const report = await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification, title: 'Scanning tracked files for credentials',
          }, async () => scanTrackedFiles(dir, await engine.trackedFiles(dir)));
          await reply(view, { type: 'results', section: 'scanSecrets', data: [
            { name: 'Tracked credential scan', ok: !report.findings.length, detail: report.checked + ' scanned · ' + report.skipped + ' skipped' },
            ...report.findings,
          ] });
          return;
        }
        if (m.type === 'backup') {
          const label = repositories.get(dir).name + '-' + new Date().toISOString().slice(0, 10) + '.bundle';
          const target = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.file(path.join(path.dirname(dir), label)), filters: { 'Git bundle': ['bundle'] },
          });
          if (!target || target.scheme !== 'file') return;
          await engine.createBackup(dir, target.fsPath);
          await writeActivity(dir, 'Created Git bundle');
          vscode.window.showInformationMessage('Verified Git backup saved. It contains committed refs and their history.');
          return;
        }
        if (m.type === 'forgeAdmin') {
          const forge = await forgeFor(dir);
          const action = await vscode.window.showQuickPick(['Inspect repository access', 'Set collaborator access', 'Update description', 'Create label'], {
            placeHolder: 'Repository administration',
          });
          if (!action) return;
          const api = (route, options) => engine.githubApi(dir, route, options);
          if (action === 'Inspect repository access') {
            const info = await (forge ? forge.repositorySettings() : api(''));
            const people = await (forge ? forge.collaborators() : api('/collaborators?per_page=100', { paginate: true }));
            await reply(view, { type: 'results', section: 'Settings', data: [
              { name: 'Default branch', detail: info.default_branch },
              ...people.map(person => ({ name: person.login, detail: Object.keys(person.permissions || {}).filter(key => person.permissions[key]).join(', ') })),
            ] });
            return;
          }
          if (action === 'Set collaborator access') {
            const login = await vscode.window.showInputBox({
              prompt: 'Collaborator username',
              validateInput: login => /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(login) ? undefined : 'Enter a forge username.',
            });
            if (!login) return;
            const access = await vscode.window.showQuickPick(['read', 'write'], { placeHolder: 'Repository access level' });
            if (!access || await vscode.window.showWarningMessage('Set ' + access + ' access for ' + login + ' on ' + repositories.get(dir).name + '?', {
              modal: true, detail: 'The forge may send an invitation or change an existing collaborator’s access.',
            }, 'Set access') !== 'Set access') return;
            await authorize(dir, m.type, [action, login, access], 'Set ' + access + ' access for ' + login);
            if (forge) await forge.setCollaborator(login, access);
            else await api('/collaborators/' + encodeURIComponent(login), {
              method: 'PUT', body: { permission: access === 'read' ? 'pull' : 'push' },
            });
            await writeActivity(dir, action);
            return;
          }
          const value = await vscode.window.showInputBox({ prompt: action === 'Create label' ? 'Label name' : 'Repository description' });
          if (value === undefined || (action === 'Create label' && !value.trim())) return;
          const color = action === 'Create label' ? await vscode.window.showInputBox({
            prompt: 'Label color (six hex digits)', value: '0052cc',
            validateInput: color => /^[a-f0-9]{6}$/i.test(color) ? undefined : 'Enter six hex digits.',
          }) : undefined;
          if (action === 'Create label' && !color) return;
          if (await vscode.window.showWarningMessage(action + ' on ' + repositories.get(dir).name + '?',
            { modal: true }, 'Apply') !== 'Apply') return;
          await authorize(dir, m.type, [action, value, color], action + ': ' + value + (color ? ' #' + color : ''));
          if (action === 'Create label') {
            if (forge) await forge.createLabel(value, color);
            else await api('/labels', { body: { name: value, color } });
          } else if (forge) await forge.updateDescription(value);
          else await api('', { method: 'PATCH', body: { description: value } });
          await writeActivity(dir, action);
          return;
        }
        if (m.type === 'collaboration') {
          const forge = await forgeFor(dir);
          const data = forge ? await forge.collaboration() : await engine.githubCollaboration(dir);
          await reply(view, { type: 'results', section: 'Settings', data });
          return;
        }
        if (m.type === 'importAudit') {
          const selected = await vscode.window.showOpenDialog({ canSelectMany: true,
            filters: { 'Legacy Corral audit journal': ['jsonl'] },
          });
          if (!selected?.length || selected.some(uri => uri.scheme !== 'file')) return;
          const files = selected.map(uri => uri.fsPath).filter(file => /^audit(?:-[a-zA-Z0-9._-]+)?[.]jsonl$/.test(path.basename(file)));
          if (files.length !== selected.length) throw Error('Select audit archives and/or audit.jsonl.');
          files.sort((a, b) => path.basename(a) === 'audit.jsonl' ? 1 :
            path.basename(b) === 'audit.jsonl' ? -1 : path.basename(a).localeCompare(path.basename(b)));
          const origin = remote.parseOrigin(await engine.origin(dir));
          const records = [];
          let size = 0;
          for (const file of files) {
            const stat = await fs.stat(file);
            size += stat.size;
            if (!stat.isFile() || size > 32 * 1024 * 1024) throw Error('Selected audit archives exceed 32 MiB.');
            records.push([path.basename(file), await fs.readFile(file, 'utf8')]);
          }
          const plan = parseLegacyAudit(records, origin.host + '/' + origin.org + '/' + origin.repo);
          if (!plan.rows.length) { void vscode.window.showInformationMessage('No verified audit records matched this repository.'); return; }
          if (await vscode.window.showWarningMessage('Import ' + plan.rows.length + ' verified audit records?', {
            modal: true, detail: plan.truncated ? 'The earliest selected record references an archive that was not selected.' : 'The selected chain starts at genesis.',
          }, 'Import') !== 'Import') return;
          await authorize(dir, m.type, plan.rows.map(row => row.id), 'Import the legacy audit journal');
          const added = await auditFor(dir).importLegacy(plan.rows);
          void vscode.window.showInformationMessage(added + ' audit records imported.');
          return;
        }
        if (m.type === 'publishAudit') {
          const endpoint = await vscode.window.showInputBox({ prompt: 'Central audit HTTPS endpoint', value: cfg().get('auditEndpoint') || '' });
          if (!endpoint) return;
          const url = auditLocation(endpoint);
          const token = await vscode.window.showInputBox({ prompt: 'Bearer token (leave blank for none)', password: true, ignoreFocusOut: true });
          if (token === undefined) return;
          if (await vscode.window.showWarningMessage('Send audit records to ' + url.hostname + '?', {
            modal: true, detail: 'The journal includes repository names, operations, timestamps and record IDs. Imported audit entries may also include actor names and decisions.',
          }, 'Send journal') !== 'Send journal') return;
          await authorize(dir, m.type, [url.href], 'Send activity journal to ' + url.hostname);
          const count = await auditFor(dir).publish(url.href, token);
          void vscode.window.showInformationMessage(count + ' audit records sent.');
          return;
        }
        if (m.type === 'activity') {
          const data = context.workspaceState.get('corral:activity', [])
            .filter(entry => entry.root === dir)
            .map(entry => ({ name: entry.operation, detail: entry.at }));
          await reply(view, { type: 'results', section: 'activity', data });
          return;
        }
        if (m.type === 'diagnostics') { await reply(view,{type:'results',section:m.type,data:await engine.diagnostics(dir)}); return; }
        if (m.type === 'diff') {
          const diff = await engine.diff(dir,String(m.file || ''));
          const doc = await vscode.workspace.openTextDocument({language:'diff',content:diff || 'No tracked diff; open the file in Source Control.'});
          await vscode.window.showTextDocument(doc); return;
        }
        if (m.type === 'pipelineLog') {
          const forge = await forgeFor(dir);
          const log = forge ? await forge.pipelineLog(Number(m.id)) : await engine.pipelineLog(dir,m.id);
          const doc = await vscode.workspace.openTextDocument({content:log}); await vscode.window.showTextDocument(doc); return;
        }
        if (m.type === 'switchBranch') {
          const name = await vscode.window.showQuickPick((await engine.branches(dir)).split('\n').filter(Boolean));
          if (name && await vscode.window.showWarningMessage('Switch to '+name+'?',{modal:true},'Switch')==='Switch') { await authorize(dir, m.type, [name], 'Switch to ' + name); await engine.switchBranch(dir,name); await refresh(view); } return;
        }
        if (m.type === 'forgeToken') {
          const { host } = remote.parseOrigin(await engine.origin(dir));
          const token = await vscode.window.showInputBox({ prompt: 'Access token for ' + host, password: true, ignoreFocusOut: true });
          if (token?.trim()) await context.secrets.store('corral:forge-token:' + host, token.trim());
          return;
        }
        if (m.type === 'importVault') {
          const file = (await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Corral vault': ['vault', 'json'] } }))?.[0];
          if (!file || file.scheme !== 'file') return;
          const stat = await fs.stat(file.fsPath);
          if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw Error('Choose a Corral vault file smaller than 16 MiB.');
          const password = await vscode.window.showInputBox({ prompt: 'Corral vault passphrase', password: true, ignoreFocusOut: true });
          if (!password) return;
          const payload = await vault.decodeVault(await fs.readFile(file.fsPath, 'utf8'), password);
          const repository = repositories.get(dir).name;
          const environments = await vscode.window.showQuickPick(vault.environments, { canPickMany: true, placeHolder: 'Import shared and ' + repository + ' entries' });
          if (!environments?.length) return;
          let imported = 0;
          for (const environment of environments) {
            imported += await vault.importEnvironment(context.secrets, dir, environment,
              vault.environmentEntries(payload, repository, environment));
          }
          void vscode.window.showInformationMessage('Imported ' + imported + ' environment entries into VS Code SecretStorage.');
          return;
        }
        if (m.type === 'syncSecret') {
          const origin = remote.parseOrigin(await engine.origin(dir));
          const environment = await vscode.window.showQuickPick(vault.environments, { placeHolder: 'Local environment' });
          if (!environment) return;
          const entries = await vault.getEnvironment(context.secrets, dir, environment);
          const name = await vscode.window.showQuickPick([...entries].filter(([, entry]) => entry.secret).map(([key]) => key), {
            placeHolder: 'Choose a secret to synchronize',
          });
          if (!name) return;
          const scope = await vscode.window.showQuickPick(['Repository', 'Environment'], { placeHolder: 'Secret scope on the forge' });
          if (!scope) return;
          const target = origin.org + '/' + origin.repo + (scope === 'Environment' ? ' · ' + environment : '');
          if (await vscode.window.showWarningMessage('Set ' + name + ' on ' + target + '?', {
            modal: true, detail: 'The forge will replace any existing secret with this name in the selected scope.',
          }, 'Set secret') !== 'Set secret') return;
          await authorize(dir, m.type, [name, scope, environment, entries.get(name).value], 'Set ' + name + ' on ' + target);
          if (origin.host === 'github.com') await engine.setGithubSecret(dir, name, entries.get(name).value, scope === 'Environment' ? environment : undefined);
          else await host.fleet.publish(origin, [{ key: name, value: entries.get(name).value, secret: true, level: scope === 'Environment' ? 'environment' : 'repository' }], scope === 'Environment' ? environment : 'dev');
          void vscode.window.showInformationMessage('Secret updated on ' + origin.host + '.');
          return;
        }
        if (m.type === 'secret') {
          const name = await vscode.window.showInputBox({prompt:'Secret name (stored locally in VS Code)'});
          if (!name || !/^[A-Z_][A-Z0-9_]*$/.test(name)) return;
          const value = await vscode.window.showInputBox({prompt:'Secret value',password:true,ignoreFocusOut:true});
          if (value !== undefined) await context.secrets.store('corral:'+dir+':'+name,value);
          return;
        }
        if (m.type === 'recoverRelease') {
          const tag = await vscode.window.showInputBox({ prompt: 'Existing SemVer tag on origin', value: project.splitTag(m.tag) ? m.tag : '' });
          if (!tag) return;
          const notes = await vscode.window.showInputBox({ prompt: 'Notes for a missing release draft' });
          if (notes === undefined || await vscode.window.showWarningMessage(
            'Recover the release for ' + tag + ' in ' + repositories.get(dir).name + '?', {
              modal: true, detail: 'Existing releases are reused. Corral creates a draft only if the release is missing and the tag exists on origin.',
            }, 'Recover release') !== 'Recover release') return;
          await authorize(dir, m.type, [tag.trim(), notes], 'Recover release ' + tag.trim());
          const forge = await forgeFor(dir);
          const result = forge ? await forge.release(tag.trim(), notes, { mustExist: true }) : await engine.recoverRelease(dir, tag.trim(), notes);
          await reply(view, { type: 'results', section: 'releases', data: [{
            name: tag, url: result.url, detail: result.created ? (result.draft ? 'Draft created from the existing tag' : 'Release created from the existing tag (this forge has no drafts)') : result.draft ? 'Existing draft' : 'Published release',
          }] });
          return;
        }
        if (m.type === 'publishRelease') {
          const forge = await forgeFor(dir);
          if (forge?.id === 'gitlab') throw Error('GitLab has no draft releases: a release is public as soon as it exists.');
          const releases = async () => (forge ? forge.releases() : JSON.parse(await engine.releases(dir)));
          const drafts = (await releases()).filter(release => release.isDraft);
          const tag = await vscode.window.showQuickPick(drafts.map(release => release.tagName), { placeHolder: 'Choose a draft release' });
          if (!tag) return;
          const confirm = await vscode.window.showWarningMessage(
            'Publish ' + tag + ' from ' + repositories.get(dir).name + '?', { modal: true }, 'Publish release');
          if (confirm !== 'Publish release') return;
          await authorize(dir, m.type, [tag], 'Publish release ' + tag);
          await (forge ? forge.publishRelease(tag) : engine.publishRelease(dir, tag));
          await reply(view, { type: 'results', section: 'releases', data: await releases() });
          return;
        }
        if (['dispatch','createIssue','createRelease'].includes(m.type)) {
          const forge = await forgeFor(dir);
          if (forge) {
            if (m.type === 'createRelease') {
              const tag = await vscode.window.showInputBox({ prompt: 'Release tag (e.g. v1.2.0 or app@1.2.0)', value: project.splitTag(m.tag) ? m.tag : '' });
              if (!tag) return;
              const notes = await vscode.window.showInputBox({ prompt: 'Description / notes' });
              if (notes === undefined || await vscode.window.showWarningMessage('Create the release ' + tag + ' on ' + forge.label + '?', {
                modal: true, detail: forge.id === 'gitlab' ? 'GitLab has no drafts: the tag and the release are public at once, and the tag starts the pipeline.' : 'A draft: the tag is made when it is published.',
              }, 'Create release') !== 'Create release') return;
              await authorize(dir, m.type, [tag.trim(), notes], 'Create release ' + tag.trim());
              await forge.release(tag.trim(), notes);
              await reply(view, { type: 'results', section: 'releases', data: await forge.releases() });
              return;
            }
            if (m.type === 'dispatch') {
              const ref = await vscode.window.showQuickPick((await engine.branches(dir)).split('\n').filter(Boolean),
                { placeHolder: 'Branch to run on ' + forge.label });
              if (!ref || ref.startsWith('-')) return;
              let workflow;
              if (forge.id !== 'gitlab') {
                const workflows = await forge.workflows();
                workflow = await vscode.window.showQuickPick(workflows.map(w => ({ label: w.name, description: w.path || w.state, id: String(w.path || w.id).split('/').pop() })), { placeHolder: 'Workflow to run' });
                if (!workflow) return;
              }
              if (await vscode.window.showWarningMessage('Run ' + (workflow?.label || 'GitLab CI') + ' for ' + ref + '?', { modal: true }, 'Run') !== 'Run') return;
              await authorize(dir, m.type, [ref, ...(workflow ? [workflow.id] : [])], 'Run ' + (workflow?.label || 'GitLab CI') + ' for ' + ref);
              await forge.dispatch(ref, workflow?.id);
              await reply(view, { type: 'results', section: 'pipelines', data: await forge.pipelines() });
              return;
            }
            const title = await vscode.window.showInputBox({ prompt: 'Issue title' });
            if (!title?.trim()) return;
            const body = await vscode.window.showInputBox({ prompt: 'Issue description' });
            if (body === undefined || await vscode.window.showWarningMessage(
              'Create this issue on ' + forge.label + ' for ' + repositories.get(dir).name + '?',
              { modal: true }, 'Create issue') !== 'Create issue') return;
            await authorize(dir, m.type, [title.trim(), body], 'Create a forge issue');
            await forge.createIssue(title.trim(), body);
            await reply(view, { type: 'results', section: 'issues', data: await forge.issues() });
            return;
          }
          let args = [];
          if (m.type === 'dispatch') {
            const workflows = JSON.parse(await engine.workflows(dir));
            const chosen = await vscode.window.showQuickPick(workflows.map(w=>({label:w.name,description:w.state,id:w.id})));
            if (!chosen) return; args=[chosen.id];
          } else {
            const title = await vscode.window.showInputBox({prompt:m.type==='createRelease'?'Release tag (e.g. v1.2.0 or app@1.2.0)':'Issue title', value: m.type==='createRelease' && project.splitTag(m.tag) ? m.tag : ''});
            if (!title) return;
            const body = await vscode.window.showInputBox({prompt:'Description / notes'});
            if (body === undefined) return; args=[title,body];
          }
          if (await vscode.window.showWarningMessage(m.type+' · '+repositories.get(dir).name,{modal:true},'Continue')!=='Continue') return;
          await authorize(dir, m.type, args, m.type + ': ' + args[0]);
          await engine[m.type](dir,...args);
          const section = {dispatch:'pipelines',createIssue:'issues',createRelease:'releases'}[m.type];
          await reply(view,{type:'results',section,data:JSON.parse(await engine[section](dir))}); return;
        }
        if (['pipelines','releases','issues','pullRequests'].includes(m.type)) {
          const forge = await forgeFor(dir);
          const data = forge ? await forge[m.type]() : JSON.parse(await engine[m.type](dir));
          await reply(view, { type: 'results', section: m.type, data }); return;
        }
        if (!['sync','start','save','publish','review','stage','unstage','quickPush','hotfix','afterMerge','deleteMarked','overwriteLocal','overwriteRemote'].includes(m.type)) return;
        const L = require('./core/lang.cjs').isFr();
        // saving to the index and back changes nothing published: no question; the others are confirmed once
        // forced: what goes away is shown first (commits, files), and origin is overwritten only once the branch is typed again
        if (['overwriteLocal','overwriteRemote'].includes(m.type)) { if (!await host.confirmForce(dir, repositories.get(dir).name, m.type)) return; }
        else if (m.type === 'hotfix') {
          const paths = Array.isArray(m.paths) ? m.paths.map(String) : [];
          const text = (L ? 'Pousser directement sur la branche par défaut de ' : 'Push straight to the default branch of ') + repositories.get(dir).name + ' ?';
          const yes = await vscode.window.showWarningMessage(text, { modal: true, detail: '« ' + String(m.message || '').split('\n')[0] + ' »\n\n' + (paths.length ? paths.slice(0, 12).join('\n') + (paths.length > 12 ? '\n… +' + (paths.length - 12) : '') : (L ? 'Les fichiers sauvegardés' : 'The saved files')) + '\n\n' + (L ? 'Sans branche ni pull request : aucune relecture, et les contrôles de pull request ne passent pas. Une protection est franchie seulement si votre compte y est autorisé. Jamais forcé.' : 'No branch, no pull request: nobody reviews it, and the checks of a pull request do not run. A protection is passed only when your account may bypass it. Never forced.') }, L ? 'Pousser le hotfix' : 'Push the hotfix');
          if (!yes) return;
        }
        else if (!['stage','unstage','afterMerge'].includes(m.type)) {
          const what = { sync: L ? 'Synchroniser' : 'Synchronize', start: L ? 'Créer la branche' : 'Create the branch', save: L ? 'Commiter' : 'Commit', publish: L ? 'Publier' : 'Publish', review: L ? 'Ouvrir la pull request' : 'Open the pull request', quickPush: L ? 'Commiter et publier' : 'Commit and publish', deleteMarked: L ? 'Supprimer la branche locale' : 'Delete the local branch' }[m.type];
          const detail = m.type === 'review' ? (m.head || '?') + ' → ' + (m.base || '?') : m.type === 'deleteMarked' ? String(m.name || '') : (m.message ? '« ' + String(m.message).split('\n')[0] + ' »' + (m.branch ? '\n' + (L ? 'Branche : ' : 'Branch: ') + m.branch : '') : '');
          const go = L ? 'Continuer' : 'Continue';
          const yes = await vscode.window.showWarningMessage(what + ' · ' + repositories.get(dir).name, { modal: true, detail: (detail ? detail + '\n\n' : '') + (L ? 'Seul ce dépôt est concerné. Corral ne force jamais un push et ne résout jamais un conflit tout seul.' : 'Only this repository is affected. Corral never force-pushes or resolves conflicts automatically.') }, go);
          if (yes !== go) return;
        }
        const current = await engine.status(dir);
        let forced = null;
        const before = { branch: current.branch, ahead: current.ahead || 0, behind: current.behind || 0, files: (current.files || []).length };
        await authorize(dir, m.type, [current.branch, current.upstream, m.name, m.message, m.paths],
          m.type + ' on ' + current.branch);
        if (m.type === 'start') await engine.start(dir, String(m.name || ''));
        else if (m.type === 'save') await engine.save(dir, String(m.message || ''), m.paths || [], { branch: m.branch ? String(m.branch) : '' });
        else if (m.type === 'quickPush') await engine.quickPush(dir, String(m.message || ''), m.paths || [], { branch: m.branch ? String(m.branch) : '' });
        else if (m.type === 'hotfix') forced = await engine.hotfix(dir, String(m.message || ''), m.paths || []);
        else if (m.type === 'stage') await engine.stage(dir, m.paths || []);
        else if (m.type === 'unstage') await engine.unstage(dir, m.paths || []);
        else if (m.type === 'deleteMarked') await engine.deleteMarked(dir, String(m.name || ''));
        else if (m.type === 'afterMerge') { const r = await engine.afterMerge(dir); if (r.marked.length) void vscode.window.showInformationMessage((require('./core/lang.cjs').isFr() ? 'Fusionnée sur la forge, à supprimer localement : ' : 'Merged on the forge, to delete locally: ') + r.marked.join(', ')); }
        else if (m.type === 'review') { const url = await engine.review(dir, await forgeFor(dir), { head: m.head ? String(m.head) : '', base: m.base ? String(m.base) : '' }); if (/^https:\/\//.test(url)) await vscode.env.openExternal(vscode.Uri.parse(url)); }
        else if (m.type === 'overwriteLocal' || m.type === 'overwriteRemote') forced = await engine[m.type](dir);
        else await engine[m.type](dir);
        const description = { overwriteLocal: 'Overwrote the local branch with origin', overwriteRemote: 'Overwrote origin with the local branch (force-with-lease)', sync: 'Synchronized branch', start: 'Created work branch', save: 'Committed selected files', publish: 'Published branch', review: 'Opened pull request', stage: 'Saved files to the index', unstage: 'Removed files from the index', quickPush: 'Committed and published', hotfix: 'Pushed a hotfix to the default branch', afterMerge: 'Cleaned after a merge on the forge', deleteMarked: 'Deleted a merged local branch' };
        await writeActivity(dir, description[m.type]);
        await refresh(view);
        // what changed, said in one line: the user sees the operation landed (and how), not only a quieter screen
        const after = await engine.status(dir).catch(() => null);
        if (after) {
          const n = (k, en, fr) => k + ' ' + (L ? fr : en);
          const b = after.branch || before.branch;
          const done = {
            sync: before.behind ? (L ? 'Synchronisé : ' : 'Synchronized: ') + b + ' · ' + n(before.behind, 'commit(s) received', 'commit(s) récupéré(s)') : (L ? 'Synchronisé : ' : 'Synchronized: ') + b + (L ? ' déjà à jour avec origin' : ' already up to date with origin'),
            publish: (L ? 'Publié : ' : 'Published: ') + b + (L ? ' sur origin' : ' on origin') + (before.ahead ? ' · ' + n(before.ahead, 'commit(s)', 'commit(s)') : ''),
            save: (L ? 'Commit créé sur ' : 'Committed on ') + b + (after.ahead ? ' · ' + n(after.ahead, 'commit(s) to publish', 'commit(s) à publier') : ''),
            quickPush: (L ? 'Commité et publié sur ' : 'Committed and published on ') + b,
            hotfix: (L ? 'Hotfix poussé sur ' : 'Hotfix pushed to ') + (forced?.base || b) + (forced?.sha ? ' · ' + forced.sha : ''),
            stage: (L ? 'Sauvegardé dans l’index' : 'Saved to the index') + ' · ' + n((m.paths || []).length || before.files, 'file(s)', 'fichier(s)'),
            unstage: (L ? 'Retiré de la sauvegarde' : 'Removed from the index') + ' · ' + n((m.paths || []).length || 1, 'file(s)', 'fichier(s)'),
            start: (L ? 'Branche créée : ' : 'Branch created: ') + b,
            afterMerge: (L ? 'Revenu sur ' : 'Back on ') + b,
            deleteMarked: (L ? 'Branche locale supprimée : ' : 'Local branch deleted: ') + String(m.name || ''),
            review: L ? 'Pull request ouverte dans le navigateur' : 'Pull request opened in the browser',
            overwriteLocal: (L ? 'Local écrasé : ' : 'Local overwritten: ') + b + (L ? ' est maintenant celle d’origin' : ' is now origin’s') + (forced?.stashed ? (L ? ' · modifications dans une remise' : ' · changes in a stash') : '') + (forced?.backup ? (L ? ' · gardé dans ' : ' · kept in ') + forced.backup : ''),
            overwriteRemote: (L ? 'origin écrasé : ' : 'origin overwritten: ') + 'origin/' + b + (L ? ' a maintenant la branche locale' : ' now holds the local branch') + (forced?.backup ? (L ? ' · ancienne pointe gardée dans ' : ' · old tip kept in ') + forced.backup : ''),
          }[m.type];
          if (done) await reply(view, { type: 'toast', tone: 'ok', text: repositories.get(dir).name + ' · ' + done });
          await reply(view, { type: 'repo:done', dir, starter: !!repositories.get(dir)?.starter });
        }
      } catch (e) {
        if (['GH_LOGIN','GH_MISSING'].includes(e.code))
          await reply(view,{type:'ghStatus',info:{state:e.code==='GH_LOGIN'?'login':'missing',detail:e.message}});
        await reply(view, { type: 'error', message: e.message });
      }
      finally { await reply(view, { type: 'idle' }); }
      }, { id: JSON.stringify(m) });
    });
    return vscode.Disposable.from(saved, messages, { dispose: () => { host.detach(view); boundViews.delete(view); } });
  }
  /**
   * A view of a plugin (a table, a graph) in a window of its own: an editor tab that can be moved, split, pinned, put in
   * a floating window or dragged to the side bar. Its first message (the page is ready) is answered with the view.
   */
  const soloPending = new Map();
  const pluginPanels = new Map();
  async function openPluginView({ id, command, title, value, run, partial, update, window: name }) {
    // on a phone, the view opens over its screen
    const phone = vscode.remote();
    if (phone) { await phone.view.postMessage({ type: 'plugin:result', id, command, value, run, partial, update }); return; }
    // one tab per view of a plugin (its title), not per command: a command that shows the same view again (a fill from
    // a review, a publish from a table) lands in the tab already open
    const key = id + ':' + (name || value?.view?.title || command);
    let p = pluginPanels.get(key);
    if (update) {
      // what follows the first look: the same tab, without bringing it back to the front; closed meanwhile, it stays closed
      const waiting = p && soloPending.get(p.webview);
      if (waiting) { if (value?.view) waiting.value = value; waiting.partial = partial; } else if (p) await p.webview.postMessage({ type: 'solo', id, command, title, value, run, partial, update }).then(undefined, () => undefined);
      return;
    }
    if (p) { p.reveal(p.viewColumn, false); await p.webview.postMessage({ type: 'solo', id, command, title, value, run, partial }).then(undefined, () => undefined); return; }
    p = vscode.window.createWebviewPanel('corral.plugin', title, { viewColumn: vscode.ViewColumn.Active, preserveFocus: false }, { enableScripts: true, retainContextWhenHidden: true });
    p.iconPath = { light: vscode.Uri.joinPath(context.extensionUri, 'media', 'corral-light.svg'), dark: vscode.Uri.joinPath(context.extensionUri, 'media', 'corral-dark.svg') };
    soloPending.set(p.webview, { type: 'solo', id, command, title, value, run, partial });
    const sub = bind(p.webview);
    pluginPanels.set(key, p);
    p.onDidDispose(() => { sub.dispose(); pluginPanels.delete(key); soloPending.delete(p.webview); });
  }
  /** The Corral panel, in the editor area; `screen` opens one of its screens. */
  async function open(screen) {
    const wanted = typeof screen === 'string' && screen ? screen : undefined;
    const phone = vscode.remote();
    if (phone) { if (wanted) await phone.view.postMessage({ type: 'navigate', screen: wanted }); return; }
    if (!panel) {
      pendingScreen = wanted;
      panel = vscode.window.createWebviewPanel('corral.workspace', 'Corral', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true });
      panel.iconPath = { light: vscode.Uri.joinPath(context.extensionUri, 'media', 'corral-light.svg'), dark: vscode.Uri.joinPath(context.extensionUri, 'media', 'corral-dark.svg') };
      const subscription = bind(panel.webview);
      panel.onDidDispose(() => { subscription.dispose(); panel = undefined; });
      return;
    }
    panel.reveal(panel.viewColumn);
    if (wanted) Promise.resolve(panel.webview.postMessage({ type: 'navigate', screen: wanted })).catch(() => undefined);
  }
  host = createHost(context, {
    engine: () => engine,
    ghPath,
    gitPath: () => cfg().get('gitPath') || 'git',
    openPanel: open,
    openPluginView,
    prepareDelivery,
    authorize: (dir, operation, parameters, detail) => authorize(dir, operation, parameters, detail),
    record: async operation => {
      const key = 'corral:activity';
      const current = context.workspaceState.get(key, []);
      await context.workspaceState.update(key, [{ root: host.where()?.starter || '', operation, at: new Date().toISOString() }, ...current].slice(0, 100));
    },
    onSelectRepo: async (dir, screen) => {
      await open(screen || 'source');
      const view = vscode.remote()?.view || panel?.webview;
      if (!view) return;
      await discover();
      const real = await fs.realpath(dir).catch(() => dir);
      selections.set(view, repositories.has(real) ? real : '');
      await refresh(view);
    },
  });
  // Corral on a phone: one more view, over https (core/mobile.cjs); off until it is turned on in the Phone screen
  // Corral on the phone itself (standalone/) says how it is started and linked; here in VS Code, nothing of it
  const alone = vscode.standalone || null, id = context.globalState.get('corral:sync:id') || (alone ? 'phone-' : 'computer-') + crypto.randomBytes(8).toString('hex');
  void context.globalState.update('corral:sync:id', id);
  const everyone = m => { for (const v of boundViews) Promise.resolve(v.postMessage(m)).catch(() => undefined); };
  syncer = createSyncer({
    state: context.globalState, secrets: context.secrets, t: (en, fr) => (require('./core/lang.cjs').isFr() ? fr : en), version: require('./package.json').version,
    where: () => host.where(), repos: () => host.repos(), git: () => cfg().get('gitPath') || 'git', id: () => id, name: () => alone?.name || require('node:os').hostname(),
    tell: everyone, refresh: async () => { await host.push(); await host.postPlugins().catch(() => undefined); everyone({ type: 'repo:changed', dir: '' }); for (const v of boundViews) if (selections.get(v)) await refresh(v).catch(() => undefined); }, isPrivate: r => host.isPrivate(r.dir),
    lockVault: () => host.execute('vault lock', () => undefined), link: alone?.link || null, about: () => host.about(),
  });
  context.subscriptions.push(syncer);
  mobile = createMobile({
    sync: syncer, workspace: () => host.where()?.workspace || (vscode.workspace.workspaceFolders || [])[0]?.uri.fsPath || '', local: alone ? { port: alone.port, control: alone.control } : null, terminal: alone?.terminal,
    saved: file => alone?.saved(file),
    root: context.extensionUri.fsPath, state: context.globalState, secrets: context.secrets, bind, ui: vscode,
    lang: () => (require('./core/lang.cjs').isFr() ? 'fr' : 'en'),
    mode: () => (['simple', 'full'].includes(cfg().get('mode')) ? cfg().get('mode') : ''),
    isTrusted: () => vscode.workspace.isTrusted,
    confirmAtComputer: (message, detail, buttons) => vscode.atComputer(() => vscode.window.showWarningMessage(message, { modal: true, detail }, ...buttons)),
    exec: (program, args, { timeout = 30000 } = {}) => new Promise(resolve => require('node:child_process').execFile(program, args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (e, stdout, stderr) => resolve({ code: e ? (typeof e.code === 'number' ? e.code : 127) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') }))),
    typeInTerminal: (name, command) => { const term = vscode.window.createTerminal({ name }); term.show(); term.sendText(command); },
    openUrl: url => { if (/^https:\/\//.test(url)) void vscode.env.openExternal(vscode.Uri.parse(url)); },
    pack: () => host.offlinePack(),
    changed: () => { const s = mobile?.state(); if (s) for (const v of boundViews) if (!v.remote) Promise.resolve(v.postMessage(s)).catch(() => undefined); },
  });
  context.subscriptions.push({ dispose: () => mobile.dispose() });
  if (alone) alone.started = mobile.apply().then(() => mobile);
  else if (mobile.config().enabled) void mobile.apply();
  // the command `corral` in every terminal of this window (the phone has its own)
  if (!alone && context.environmentVariableCollection) try {
    const shell = require('./core/shell.cjs').createShell({
      storage: context.globalStorageUri.fsPath, language: require('./core/lang.cjs').isFr() ? 'fr' : 'en',
      name: vscode.workspace.workspaceFile?.fsPath || (vscode.workspace.workspaceFolders || []).map(f => f.uri.fsPath).join('|') || 'no folder ' + process.pid,
      run: (args, { out, cwd, token }) => host.execute(args, out, { cwd, token }),
    });
    const set = context.environmentVariableCollection, late = { applyAtProcessCreation: true, applyAtShellIntegration: true };
    set.description = 'corral';
    set.clear();
    // again once the profile of the shell has run: many of them rewrite PATH
    set.prepend('PATH', shell.bin + path.delimiter, late);
    for (const [k, v] of Object.entries(shell.env)) set.replace(k, v);
    context.subscriptions.push(shell);
  } catch (e) { console.error('Corral: no corral command in the terminals', e); }
  const sidebar = createSidebar(context, host);
  const launcher = vscode.window.createStatusBarItem('corral.open', vscode.StatusBarAlignment.Left, 20);
  launcher.name = 'Corral';
  launcher.text = '$(corral-mark) Corral';
  launcher.tooltip = 'Corral';
  launcher.command = 'corral.open';
  launcher.show();
  host.onDidChange(state => {
    const missing = state.repos.filter(r => r.enabled && !r.cloned).length;
    const fr = require('./core/lang.cjs').isFr();
    launcher.text = '$(corral-mark) Corral' + (missing ? ' · ' + missing + (fr ? ' à cloner' : ' to clone') : '');
    launcher.tooltip = state.where ? state.where.starter + (state.vault.unlocked ? (fr ? ' · coffre ouvert' : ' · vault open') : '') : (fr ? 'Ouvrir Corral' : 'Open Corral');
    vscode.commands.executeCommand('setContext', 'corral.hasStarter', !!state.where);
    vscode.commands.executeCommand('setContext', 'corral.vaultOpen', !!state.vault.unlocked);
  });
  const run = line => host.execute(line, (text, tone) => (tone === 'bad' ? vscode.window.showErrorMessage(text) : undefined));
  context.subscriptions.push(...require('./core/form-editor.cjs').register(context));
  context.subscriptions.push(
    launcher, sidebar, host,
    vscode.window.registerTerminalProfileProvider('corral.terminal', { provideTerminalProfile: () => new vscode.TerminalProfile({ name: 'Corral', pty: host.pseudoterminal(), iconPath: vscode.Uri.joinPath(context.extensionUri, 'media', 'corral.svg') }) }),
    vscode.commands.registerCommand('corral.open', screen => open(typeof screen === 'string' ? screen : 'home')),
    vscode.commands.registerCommand('corral.fleet', () => open('fleet')),
    vscode.commands.registerCommand('corral.mobile', () => open('mobile')),
    vscode.commands.registerCommand('corral.detach', async () => {
      await open();
      try { await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow'); }
      catch { vscode.window.showWarningMessage(require('./core/lang.cjs').isFr() ? 'Cette version de VS Code ne sait pas ouvrir un onglet dans une fenêtre à part (VS Code 1.86 ou plus récent).' : 'This VS Code cannot move a tab into its own window (VS Code 1.86 or later).'); }
    }),
    vscode.commands.registerCommand('corral.attach', async () => {
      await open();
      for (const id of ['workbench.action.moveEditorToMainWindow', 'workbench.action.restoreEditorsToMainWindow']) {
        try { await vscode.commands.executeCommand(id); return; } catch { /* next */ }
      }
    }),
    vscode.commands.registerCommand('corral.newWorkspace', () => host.newWorkspace().catch(e => vscode.window.showErrorMessage(e.message))),
    vscode.commands.registerCommand('corral.initWorkspace', () => host.initWorkspace().catch(e => vscode.window.showErrorMessage(e.message))),
    vscode.commands.registerCommand('corral.forge', () => run('forge login')),
    vscode.commands.registerCommand('corral.docs', async () => {
      const fr = require('./core/lang.cjs').isFr();
      const docs = [['README.md', fr ? 'Vue d’ensemble' : 'Overview'], ['docs/demarrage.md', fr ? 'Prise en main' : 'Getting started'], ['docs/reglages.md', fr ? 'Réglages à faire' : 'Settings checklist'], ['docs/telephone.md', fr ? 'Corral sur le téléphone' : 'Corral on the phone'], ['docs/forges.md', fr ? 'Les forges' : 'Forges'], ['docs/flotte.md', fr ? 'La flotte et repos.txt' : 'The fleet and repos.txt'], ['docs/conformite.md', fr ? 'Conformité' : 'Conformity'], ['docs/environnement.md', 'corral.env'], ['docs/coffre.md', fr ? 'Le coffre' : 'The vault'], ['docs/terminal.md', fr ? 'Terminal et commandes' : 'Terminal and commands'], ['docs/scripts.md', 'Scripts'], ['docs/depot.md', fr ? 'Écrans du dépôt' : 'Repository screens'], ['docs/documents.md', fr ? 'Documents et pack d’assets' : 'Documents and assets pack'], ['docs/migration.md', fr ? 'Venir de l’ancienne CLI' : 'Coming from the CLI'], ['docs/securite.md', fr ? 'Principes de sécurité' : 'Security principles'], ['docs/plugins.md', 'Plugins'], ['docs/faq.md', fr ? 'Questions fréquentes' : 'Questions and troubleshooting'], ['docs/notes-de-version.md', fr ? 'Notes de version' : 'Release notes']];
      const pick = await vscode.window.showQuickPick(docs.map(([file, label]) => ({ label, description: file, file })), { title: fr ? 'Documentation Corral (en français)' : 'Corral documentation (in French)' });
      if (pick) await vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.joinPath(context.extensionUri, ...pick.file.split('/')));
    }),
    vscode.commands.registerCommand('corral.conformity', () => open('conformity')),
    vscode.commands.registerCommand('corral.environment', () => open('env')),
    vscode.commands.registerCommand('corral.vault', () => open('vault')),
    vscode.commands.registerCommand('corral.commands', () => open('commands')),
    vscode.commands.registerCommand('corral.terminal', () => host.openTerminal()),
    vscode.commands.registerCommand('corral.miniTerminal', () => open('terminal')),
    vscode.commands.registerCommand('corral.cloneAll', () => run('bootstrap')),
    vscode.commands.registerCommand('corral.fetchAll', () => run('fetch')),
    vscode.commands.registerCommand('corral.pullAll', () => run('pull')),
    vscode.commands.registerCommand('corral.doctor', () => open('conformity').then(() => panel?.webview.postMessage({ type: 'run:doctor' }))),
    vscode.commands.registerCommand('corral.vaultUnlock', () => host.handle(panel?.webview || { postMessage: async () => true }, { type: 'vault:unlock' })),
    vscode.commands.registerCommand('corral.vaultLock', () => run('vault lock')),
    vscode.commands.registerCommand('corral.editRepos', () => run('repos edit')),
    vscode.commands.registerCommand('corral.editEnv', () => run('env edit')),
    vscode.commands.registerCommand('corral.addRepo', async () => {
      const name = await vscode.window.showInputBox({ prompt: require('./core/lang.cjs').isFr() ? 'Nom du dépôt à ajouter à repos.txt' : 'Name of the repository to add to repos.txt' });
      if (name) await run('repos add ' + JSON.stringify(name));
    }),
    vscode.commands.registerCommand('corral.guide', () => vscode.commands.executeCommand('workbench.action.openWalkthrough', 'Flipova.corral#corral.start', false)),
    vscode.commands.registerCommand('corral.refresh', () => { host.push(); return panel ? refresh(panel.webview) : open('home'); }),
    vscode.commands.registerCommand('corral.settings', () => vscode.commands.executeCommand('workbench.action.openSettings', '@ext:Flipova.corral')),
    vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('corral.language')) for (const v of boundViews) { try { v.html = pageHtml(v); } catch { boundViews.delete(v); } } if (e.affectsConfiguration('corral')) { engine = git(); host.push(); } })
  );
  host.push().catch(() => undefined);
}
module.exports = { activate };
