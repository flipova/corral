'use strict';
const vscode = require('vscode');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { createGit } = require('./core/git.cjs');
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
function activate(context) {
  let panel;
  const auditFor = root => createAudit(path.join(context.globalStorageUri.fsPath, 'audit',
    crypto.createHash('sha256').update(root).digest('hex')));
  const cfg = () => vscode.workspace.getConfiguration('corral');
  const git = () => createGit({ git: cfg().get('gitPath'), gh: cfg().get('githubCliPath') });
  let engine = git();
  let repositories = new Map(), busy = false;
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
    repositories = next;

  }
  async function send(view, message) { await view.postMessage(message); }
  async function refresh(view) {
    await discover();
    const previous = selections.get(view);
    const selected = repositories.has(previous) ? previous : '';
    selections.set(view, selected);
    let state = null, error = '';
    if (selected) try { state = await engine.status(selected); } catch (e) { error = e.message; }
    await send(view, { type: 'state', repositories: [...repositories.values()], selected, state, error });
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
    const { host } = remote.parseOrigin(origin);
    if (host === 'github.com') return null;
    return remote.connect(origin, {
      types: cfg().get('forgeTypes'),
      tokenFor: host => context.secrets.get('corral:forge-token:' + host),
    });
  }
  async function authorize(root, operation, parameters = [], detail = operation, background = false) {
    const ancestors = [...(vscode.workspace.workspaceFolders || [])
      .filter(folder => folder.uri.scheme === 'file').map(folder => folder.uri.fsPath), cfg().get('workspaceRoot')];
    const roots = [root];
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
    if (forge && !['gitea', 'forgejo'].includes(forge.id)) throw Error('Monitoring requires an Actions repository.');
    const api = (route, options) => engine.githubApi(dir, route, options);
    const set = forge ? null : (name, value) => engine.setGithubVariable(dir, name, value);
    return {
      origin: location,
      readRouting: () => runnerRouting(forge ? forge.routingApi : api, set),
      writeRouting: value => runnerRouting(forge ? forge.routingApi : api, set, value),
      readRunners: () => forge ? forge.runners() : engine.runners(dir),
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
  async function applyGeneratedFiles(root, files, operation) {
    if (operation) await authorize(root, operation, files.map(file => [file.path, file.content]), 'Apply changes to ' + files.map(file => file.path).join(', '));
    const edit = new vscode.WorkspaceEdit();
    const documents = [];
    for (const file of files) {
      const target = await migration.safeDestination(root, file.path);
      const uri = vscode.Uri.file(target);
      if (file.current === null) {
        try {
          await fs.lstat(target);
          throw Error(file.path + ' was created since the preview.');
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        edit.createFile(uri, { overwrite: false, ignoreIfExists: false });
        edit.insert(uri, new vscode.Position(0, 0), file.content);
        continue;
      }
      const doc = await vscode.workspace.openTextDocument(uri);
      if (doc.isDirty || doc.getText() !== file.current) throw Error(file.path + ' changed since the preview.');
      documents.push({ doc, version: doc.version });
      edit.replace(uri, new vscode.Range(doc.positionAt(0), doc.positionAt(file.current.length)), file.content);
    }
    if (documents.some(({ doc, version }) => doc.version !== version || doc.isDirty)) {
      throw Error('A file changed during preparation. Generate a new preview.');
    }
    if (!await vscode.workspace.applyEdit(edit)) throw Error('VS Code could not apply all generated changes. Review the working tree.');
    await vscode.window.showInformationMessage('Generated changes are open in the workspace. Review and save the files in VS Code.');
  }
  function bind(view) {
    view.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')] };
    const nonce = crypto.randomBytes(24).toString('base64');
    const uri = name => view.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', name));
    view.html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src '+view.cspSource+'; script-src \'nonce-'+nonce+'\';"><link rel="stylesheet" href="'+uri('style.css')+'"></head><body><main id="app"></main><script nonce="'+nonce+'" src="'+uri('app.js')+'"></script></body></html>';
    return view.onDidReceiveMessage(async m => {
      if (!m || typeof m.type !== 'string') return;
      if (busy) { await send(view, {type:'error',message:'Another operation is running. Try again.'}); await send(view,{type:'idle'}); return; }
      if (!vscode.workspace.isTrusted) { await send(view,{type:'error',message:'Trust this workspace before using Corral.'}); await send(view,{type:'idle'}); return; }
      busy = true;
      try {
        if (m.type === 'ready' || m.type === 'refresh') { await refresh(view); return; }
        if (m.type === 'select') { selections.set(view, repositories.has(m.id) ? m.id : ''); await refresh(view); return; }
        if (m.type === 'settings') { await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:flipova.corral'); return; }
        if (m.type === 'open') { open(); return; }
        if (m.type === 'importSettings') {
          const file = (await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Corral environment': ['env'] } }))?.[0];
          if (!file || file.scheme !== 'file') return;
          const entries = migration.readLegacySettings(await fs.readFile(file.fsPath, 'utf8'), file.fsPath);
          if (!entries.length) {
            await vscode.window.showInformationMessage('No supported Corral settings in this file.');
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
          if (!found.length) await vscode.window.showInformationMessage('No repositories from the list were found in that folder.');
          if(added.length && await vscode.window.showInformationMessage('Add '+added.length+' existing repositories to this workspace?',{modal:true},'Add')==='Add') {
            vscode.workspace.updateWorkspaceFolders((vscode.workspace.workspaceFolders||[]).length,0,...added);
          }
          await refresh(view); return;
        }
        if (m.type === 'remoteProjects' || m.type === 'createRemoteProject') {
          const creating = m.type === 'createRemoteProject';
          const value = await vscode.window.showInputBox({
            prompt: creating ? 'Private GitHub repository (owner/name)' : 'GitHub user or organization',
            ignoreFocusOut: true,
          });
          if (!value?.trim()) return;
          const name = value.trim();
          if (!creating) {
            await send(view, { type: 'results', section: 'Projects', data: await engine.remoteProjects(undefined, name) });
            return;
          }
          if (await vscode.window.showWarningMessage('Create private repository ' + name + ' on GitHub?',
            { modal: true }, 'Create repository') !== 'Create repository') return;
          const url = await engine.createRemoteProject(undefined, name);
          await send(view, { type: 'results', section: 'Projects', data: [{ name, url, detail: 'Private' }] });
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
          else await vscode.window.showInformationMessage('Bare mirror restored in ' + root);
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
          const existing = vscode.workspace.workspaceFolders || [];
          vscode.workspace.updateWorkspaceFolders(existing.length, 0, { uri: vscode.Uri.file(root) });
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
        if (!dir || !repositories.has(dir)) throw new Error('Choose a repository first.');
        if (m.type === 'projectStarter') {
          const candidates = await migration.projectStarter(dir);
          if (!candidates.length) {
            await vscode.window.showInformationMessage('This project already has a README, CI contract and Git ignore file.');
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
          await send(view,{type:'results',section:m.type,data:data.map(x=>({...x,ok:x.ok??x.exists}))}); return;
        }
        if (m.type === 'generateWorkflow') {
          const forge = await vscode.window.showQuickPick([
            { label: 'GitHub Actions', id: 'github' }, { label: 'GitLab CI', id: 'gitlab' },
          ], { placeHolder: 'Workflow format' });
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
          })), { canPickMany: true, placeHolder: 'Choose generated files to preview' });
          for (const item of chosen || []) {
            const doc = await vscode.workspace.openTextDocument({ language: 'yaml', content: item.file.content });
            await vscode.window.showTextDocument(doc, { preview: false });
          }
          const eligible = (chosen || []).map(item => item.file).filter(file => !['current', 'modified', 'unmanaged'].includes(file.state));
          if (eligible.length && await vscode.window.showInformationMessage(
            'Apply ' + eligible.length + ' generated CI files to the workspace?', { modal: true }, 'Apply') === 'Apply') {
            await applyGeneratedFiles(dir, eligible, m.type);
          }
          return;
        }
        if (m.type === 'syncManifests') {
          const tag = await vscode.window.showInputBox({ prompt: 'Version to synchronize in the local manifests' });
          if (!tag) return;
          const plan = await migration.manifestPlan(dir, tag.trim());
          const chosen = await vscode.window.showQuickPick(plan.changes.map(change => ({
            label: change.path, description: change.from + ' → ' + change.to, change,
          })), { canPickMany: true, placeHolder: 'Select manifest changes to preview' });
          for (const item of chosen || []) {
            const previous = await vscode.window.showTextDocument(vscode.Uri.file(await project.inside(dir, item.change.path)));
            const generated = await vscode.workspace.openTextDocument({ language: previous.languageId, content: item.change.content });
            await vscode.commands.executeCommand('vscode.diff', previous.uri, generated.uri, 'Version changes · ' + item.change.path);
          }
          if (chosen?.length && await vscode.window.showInformationMessage(
            'Apply the version changes to ' + chosen.length + ' files?', { modal: true }, 'Apply') === 'Apply') {
            await applyGeneratedFiles(dir, chosen.map(item => item.change), m.type);
          }
          const results = plan.changes.map(change => ({ name: change.path, detail: change.from + ' → ' + change.to }));
          results.push(...plan.skipped.map(file => ({ name: file.path, detail: file.reason })));
          await send(view, { type: 'results', section: 'releases', data: results });
          return;
        }
        if (m.type === 'releaseProtection') {
          if (await forgeFor(dir)) throw Error('Corral release channel rulesets require a GitHub origin.');
          const api = (route, options) => engine.githubApi(dir, route, options);
          const current = await githubProtection(api);
          const reviews = await vscode.window.showQuickPick(['0', '1', '2', '3', '4', '5', '6'], {
            placeHolder: 'Required approving reviews for protected branches',
          });
          if (reviews === undefined) return;
          if (await vscode.window.showWarningMessage('Add release protection rulesets to ' + repositories.get(dir).name + '?', {
            modal: true, detail: 'Existing rulesets are preserved. New rules require pull requests on the default and release branches and prevent moving or deleting release tags.',
          }, 'Add rulesets') !== 'Add rulesets') return;
          await authorize(dir, 'protectBranch', ['channels', current.branch, reviews], 'Protect release branches and tags with ' + reviews + ' approving reviews');
          const created = await protectGithubChannels(api, current.branch, Number(reviews));
          await send(view, { type: 'results', section: 'Settings', data: [
            ...created.map(name => ({ name, detail: 'Added' })),
            ...(!created.length ? [{ name: 'Existing rulesets preserved' }] : []),
          ] });
          return;
        }
        if (m.type === 'editGithubRules') {
          if (await forgeFor(dir)) throw Error('This ruleset editor requires a GitHub origin.');
          const api = (route, options) => engine.githubApi(dir, route, options);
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
          const forge = await forgeFor(dir);
          const api = (route, options) => engine.githubApi(dir, route, options);
          const current = await (forge ? forge.projectProtection() : githubProtection(api));
          await send(view, { type: 'results', section: 'Settings', data: [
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
          await send(view, { type: 'results', section: 'Settings', data: [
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
          await vscode.window.showInformationMessage('Runner monitoring enabled for this workspace.');
          return;
        }
        if (m.type === 'runnerService') {
          if (process.platform !== 'linux') throw Error('User service control requires systemd on the extension host.');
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
          await send(view, { type: 'results', section: 'CI', data: [
            { name: unit, detail: [state.LoadState, state.ActiveState, state.SubState].filter(Boolean).join(' · ') },
          ] });
          return;
        }
        if (m.type === 'runnerAdmin') {
          const forge = await forgeFor(dir);
          const origin = remote.parseOrigin(await engine.origin(dir));
          const api = (route, options) => engine.githubApi(dir, route, options);
          const actions = ['Open runner setup in forge'];
          const provider = forge?.id || 'github';
          const providerName = forge?.label || 'GitHub';
          const installAction = 'Install ' + providerName + ' runner on extension host';
          if (['github', 'gitlab', 'gitea', 'forgejo'].includes(provider)) actions.push(installAction);
          if (!forge) actions.push('Generate GitHub registration token', 'Add GitHub runner labels', 'Remove GitHub runner');
          if (forge?.id === 'gitlab') actions.push('Pause or resume project runner');
          if (!forge || ['gitea', 'forgejo'].includes(forge.id)) actions.push('Switch runner routing');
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
          if (action === 'Generate GitHub registration token') {
            const confirmed = await vscode.window.showWarningMessage('Generate a runner registration token for ' + origin.org + '/' + origin.repo + '?', {
              modal: true, detail: 'The token will be copied to the clipboard. Use it only on a trusted runner host.',
            }, 'Generate and copy');
            if (confirmed !== 'Generate and copy') return;
            await authorize(dir, m.type, [origin.org, origin.repo, 'registration'], 'Generate a runner registration token');
            const registration = await api('/actions/runners/registration-token', { body: {} });
            if (!registration?.token) throw Error('GitHub did not return a registration token.');
            await vscode.env.clipboard.writeText(registration.token);
            await vscode.window.showInformationMessage('Registration token copied. Follow the runner setup instructions on GitHub.');
            return;
          }
          if (action === 'Add GitHub runner labels' || action === 'Remove GitHub runner') {
            const runners = await engine.runners(dir);
            const chosen = await vscode.window.showQuickPick(runners.filter(runner => Number.isSafeInteger(runner.id)).map(runner => ({
              label: runner.name, description: runner.detail, runner,
            })), { placeHolder: 'Select a repository runner' });
            if (!chosen) return;
            const remove = action === 'Remove GitHub runner';
            const labels = remove ? '' : await vscode.window.showInputBox({ prompt: 'Labels to add, separated by commas' });
            if (labels === undefined) return;
            const names = remove ? [] : runnerLabels(labels);
            const label = remove ? 'Remove runner' : 'Add labels';
            if (await vscode.window.showWarningMessage(label + ' for ' + chosen.label + '?', {
              modal: true, detail: remove
                ? 'GitHub will unregister this runner from the repository. The local service is managed separately.'
                : 'Existing labels will be preserved.',
            }, label) !== label) return;
            await authorize(dir, remove ? 'removeRunner' : m.type, [chosen.runner.id, names], label + ' for ' + chosen.label);
            await githubRunnerChange(api, chosen.runner.id, remove ? 'remove' : 'add-labels', labels);
            await send(view, { type: 'results', section: 'CI', data: await engine.runners(dir) });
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
            await send(view, { type: 'results', section: 'CI', data: await forge.runners() });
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
          await send(view, { type: 'results', section: 'CI', data: [{ name: 'CORRAL_RUNS_ON', detail: value }] });
          return;
        }
        if (m.type === 'runners') {
          const forge = await forgeFor(dir);
          await send(view, { type: 'results', section: 'CI', data: await (forge ? forge.runners() : engine.runners(dir)) });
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
            await vscode.window.showInformationMessage('No VS Code tasks are available for this repository. Open it as a workspace folder to use its tasks.');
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
          await send(view, { type: 'results', section: 'releases', data: [{ name: tag }] });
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
          if (!plan.items.length) { await vscode.window.showInformationMessage('The translation cache is up to date.'); return; }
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
          const githubPages = repository.host === 'github.com' && !repository.org.includes('/')
            ? 'https://' + repository.org + '.github.io/' + (repository.repo === repository.org + '.github.io' ? '' : repository.repo + '/')
            : undefined;
          const siteUrl = await vscode.window.showInputBox({ prompt: 'Public documentation site URL', value: githubPages });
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
          await send(view, { type: 'results', section: 'Docs', data: [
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
          await send(view, { type: 'results', section: 'Security', data: [
            { name: 'Tracked credential scan', detail: report.checked + ' scanned · ' + report.skipped + ' skipped' },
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
            await send(view, { type: 'results', section: 'Settings', data: [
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
          const data = await engine.githubCollaboration(dir);
          await send(view, { type: 'results', section: 'Settings', data });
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
          if (!plan.rows.length) { await vscode.window.showInformationMessage('No verified audit records matched this repository.'); return; }
          if (await vscode.window.showWarningMessage('Import ' + plan.rows.length + ' verified audit records?', {
            modal: true, detail: plan.truncated ? 'The earliest selected record references an archive that was not selected.' : 'The selected chain starts at genesis.',
          }, 'Import') !== 'Import') return;
          await authorize(dir, m.type, plan.rows.map(row => row.id), 'Import the legacy audit journal');
          const added = await auditFor(dir).importLegacy(plan.rows);
          await vscode.window.showInformationMessage(added + ' audit records imported.');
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
          await vscode.window.showInformationMessage(count + ' audit records sent.');
          return;
        }
        if (m.type === 'activity') {
          const data = context.workspaceState.get('corral:activity', [])
            .filter(entry => entry.root === dir)
            .map(entry => ({ name: entry.operation, detail: entry.at }));
          await send(view, { type: 'results', section: 'Settings', data });
          return;
        }
        if (m.type === 'diagnostics') { await send(view,{type:'results',section:m.type,data:await engine.diagnostics(dir)}); return; }
        if (m.type === 'diff') {
          const diff = await engine.diff(dir,String(m.file || ''));
          const doc = await vscode.workspace.openTextDocument({language:'diff',content:diff || 'No tracked diff; open the file in Source Control.'});
          await vscode.window.showTextDocument(doc); return;
        }
        if (m.type === 'pipelineLog') {
          const log = await engine.pipelineLog(dir,m.id);
          const doc = await vscode.workspace.openTextDocument({content:log}); await vscode.window.showTextDocument(doc); return;
        }
        if (m.type === 'switchBranch') {
          const name = await vscode.window.showQuickPick((await engine.branches(dir)).split('\n').filter(Boolean));
          if (name && await vscode.window.showWarningMessage('Switch to '+name+'?',{modal:true},'Switch')==='Switch') { await authorize(dir, m.type, [name], 'Switch to ' + name); await engine.switchBranch(dir,name); await refresh(view); } return;
        }
        if (m.type === 'forgeToken') {
          const { host } = remote.parseOrigin(await engine.origin(dir));
          if (host === 'github.com') throw Error('Authenticate GitHub CLI to access this repository.');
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
          await vscode.window.showInformationMessage('Imported ' + imported + ' environment entries into VS Code SecretStorage.');
          return;
        }
        if (m.type === 'syncSecret') {
          const origin = remote.parseOrigin(await engine.origin(dir));
          if (origin.host !== 'github.com') throw Error('Secret synchronization is currently available for GitHub repositories.');
          const environment = await vscode.window.showQuickPick(vault.environments, { placeHolder: 'Local environment' });
          if (!environment) return;
          const entries = await vault.getEnvironment(context.secrets, dir, environment);
          const name = await vscode.window.showQuickPick([...entries].filter(([, entry]) => entry.secret).map(([key]) => key), {
            placeHolder: 'Choose a secret to synchronize',
          });
          if (!name) return;
          const scope = await vscode.window.showQuickPick(['Repository', 'Environment'], { placeHolder: 'GitHub secret scope' });
          if (!scope) return;
          const target = origin.org + '/' + origin.repo + (scope === 'Environment' ? ' · ' + environment : '');
          if (await vscode.window.showWarningMessage('Set ' + name + ' on ' + target + '?', {
            modal: true, detail: 'GitHub will replace any existing secret with this name in the selected scope.',
          }, 'Set secret') !== 'Set secret') return;
          await authorize(dir, m.type, [name, scope, environment, entries.get(name).value], 'Set ' + name + ' on ' + target);
          await engine.setGithubSecret(dir, name, entries.get(name).value, scope === 'Environment' ? environment : undefined);
          await vscode.window.showInformationMessage('GitHub secret updated.');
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
          const tag = await vscode.window.showInputBox({ prompt: 'Existing SemVer tag on origin' });
          if (!tag) return;
          const notes = await vscode.window.showInputBox({ prompt: 'Notes for a missing release draft' });
          if (notes === undefined || await vscode.window.showWarningMessage(
            'Recover the release for ' + tag + ' in ' + repositories.get(dir).name + '?', {
              modal: true, detail: 'Existing releases are reused. Corral creates a draft only if the release is missing and the tag exists on origin.',
            }, 'Recover release') !== 'Recover release') return;
          await authorize(dir, m.type, [tag.trim(), notes], 'Recover release ' + tag.trim());
          const result = await engine.recoverRelease(dir, tag.trim(), notes);
          await send(view, { type: 'results', section: 'releases', data: [{
            name: tag, url: result.url, detail: result.created ? 'Draft created from the existing tag' : result.draft ? 'Existing draft' : 'Published release',
          }] });
          return;
        }
        if (m.type === 'publishRelease') {
          const drafts = JSON.parse(await engine.releases(dir)).filter(release => release.isDraft);
          const tag = await vscode.window.showQuickPick(drafts.map(release => release.tagName), { placeHolder: 'Choose a draft release' });
          if (!tag) return;
          const confirm = await vscode.window.showWarningMessage(
            'Publish ' + tag + ' from ' + repositories.get(dir).name + '?', { modal: true }, 'Publish release');
          if (confirm !== 'Publish release') return;
          await authorize(dir, m.type, [tag], 'Publish release ' + tag);
          await engine.publishRelease(dir, tag);
          await send(view, { type: 'results', section: 'releases', data: JSON.parse(await engine.releases(dir)) });
          return;
        }
        if (['dispatch','createIssue','createRelease'].includes(m.type)) {
          const forge = await forgeFor(dir);
          if (forge) {
            if (m.type === 'createRelease') throw Error('Draft release creation currently requires a GitHub origin.');
            if (m.type === 'dispatch') {
              if (forge.id !== 'gitlab') throw Error('Dispatch this workflow from ' + forge.label + '.');
              const ref = await vscode.window.showQuickPick((await engine.branches(dir)).split('\n').filter(Boolean),
                { placeHolder: 'Branch to run on GitLab' });
              if (!ref || ref.startsWith('-')) return;
              if (await vscode.window.showWarningMessage('Run GitLab CI for ' + ref + '?', { modal: true }, 'Run') !== 'Run') return;
              await authorize(dir, m.type, [ref], 'Run GitLab CI for ' + ref);
              await forge.dispatch(ref);
              await send(view, { type: 'results', section: 'pipelines', data: await forge.pipelines() });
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
            await send(view, { type: 'results', section: 'issues', data: await forge.issues() });
            return;
          }
          let args = [];
          if (m.type === 'dispatch') {
            const workflows = JSON.parse(await engine.workflows(dir));
            const chosen = await vscode.window.showQuickPick(workflows.map(w=>({label:w.name,description:w.state,id:w.id})));
            if (!chosen) return; args=[chosen.id];
          } else {
            const title = await vscode.window.showInputBox({prompt:m.type==='createRelease'?'SemVer tag (e.g. v1.2.0)':'Issue title'});
            if (!title) return;
            const body = await vscode.window.showInputBox({prompt:'Description / notes'});
            if (body === undefined) return; args=[title,body];
          }
          if (await vscode.window.showWarningMessage(m.type+' · '+repositories.get(dir).name,{modal:true},'Continue')!=='Continue') return;
          await authorize(dir, m.type, args, m.type + ': ' + args[0]);
          await engine[m.type](dir,...args);
          const section = {dispatch:'pipelines',createIssue:'issues',createRelease:'releases'}[m.type];
          await send(view,{type:'results',section,data:JSON.parse(await engine[section](dir))}); return;
        }
        if (['pipelines','releases','issues','pullRequests'].includes(m.type)) {
          const forge = await forgeFor(dir);
          const data = forge ? await forge[m.type]() : JSON.parse(await engine[m.type](dir));
          await send(view, { type: 'results', section: m.type, data }); return;
        }
        if (!['sync','start','save','publish','review'].includes(m.type)) return;
        const yes = await vscode.window.showWarningMessage(m.type+' · '+repositories.get(dir).name, { modal: true, detail: 'Only this repository is affected. Corral never force-pushes or resolves conflicts automatically.' }, 'Continue');
        if (yes !== 'Continue') return;
        const current = await engine.status(dir);
        await authorize(dir, m.type, [current.branch, current.upstream, m.name, m.message, m.paths],
          m.type + ' on ' + current.branch);
        if (m.type === 'start') await engine.start(dir, String(m.name || ''));
        else if (m.type === 'save') await engine.save(dir, String(m.message || ''), m.paths);
        else if (m.type === 'review') { const url = await engine.review(dir, await forgeFor(dir)); if (/^https:\/\//.test(url)) await vscode.env.openExternal(vscode.Uri.parse(url)); }
        else await engine[m.type](dir);
        const description = { sync: 'Synchronized branch', start: 'Created work branch', save: 'Committed selected files', publish: 'Published branch', review: 'Opened pull request' };
        await writeActivity(dir, description[m.type]);
        await refresh(view);
      } catch (e) { await send(view, { type: 'error', message: e.message }); }
      finally { busy = false; await send(view, { type: 'idle' }); }
    });
  }
  function open() {
    if (panel) { panel.reveal(); return; }
    panel = vscode.window.createWebviewPanel('corral.workspace', 'Corral', vscode.ViewColumn.One, { enableScripts: true, retainContextWhenHidden: true });
    const subscription = bind(panel.webview);
    panel.onDidDispose(() => { subscription.dispose(); panel = undefined; });
  }
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('corral.home', { resolveWebviewView(view) { const sub = bind(view.webview); view.onDidDispose(() => sub.dispose()); } }),
    vscode.commands.registerCommand('corral.open', open),
    vscode.commands.registerCommand('corral.refresh', () => panel ? refresh(panel.webview) : open()),
    vscode.commands.registerCommand('corral.settings', () => vscode.commands.executeCommand('workbench.action.openSettings', '@ext:flipova.corral')),
    vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('corral')) engine = git(); })
  );
}
module.exports = { activate };
