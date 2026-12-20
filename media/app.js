(() => {
  const api = acquireVsCodeApi();
  const root = document.getElementById('app');
  let model = { repositories: [], selected: '', state: null }, section = 'Source', busy = false, error = '', results = [], draft = '', picks = new Set();
  const node = (tag, text, cls) => { const el = document.createElement(tag); if (text != null) el.textContent = text; if (cls) el.className = cls; return el; };
  function action(label, type, extra = {}, cls = '') { const b = node('button', label, cls); b.disabled = busy; b.onclick = () => request(type, extra); return b; }
  function request(type, extra = {}) { busy = true; error = ''; root.querySelectorAll('button').forEach(b => b.disabled = true); api.postMessage({ type, ...extra }); }
  function render() {
    root.replaceChildren();
    const header = node('header'); header.append(node('h1','Corral'), node('p','Your development workspace','muted'), action('Open full workspace','open',{},'secondary')); root.append(header);
    const select = node('select'); select.setAttribute('aria-label','Repository'); const empty = node('option','Choose a repository'); empty.value = ''; select.append(empty);
    for (const r of model.repositories) { const o = node('option',r.name); o.value = r.id; select.append(o); }
    select.value = model.selected; select.disabled = busy; select.onchange = () => { section='Source'; results=[]; draft=''; picks.clear(); request('select',{id:select.value}); }; root.append(select);
    const nav = node('nav'); for (const s of ['Projects','Source','PRs','CI','Releases','Issues','Docs','Security','Settings']) { const b = node('button',s,s===section?'active':''); b.disabled=busy; b.onclick = () => { section=s; results=[]; render(); const t={PRs:'pullRequests',CI:'pipelines',Releases:'releases',Issues:'issues',Security:'diagnostics'}[s]; if(t)request(t); }; nav.append(b); } root.append(nav);
    if(error || model.error)root.append(node('p',error||model.error,'error'));
    if (section === 'Projects') {
      const box = node('section');
      box.append(node('h2','Projects'), action('Import repos.txt','importRepos'), action('Find GitHub repositories','remoteProjects'), action('Create private repository','createRemoteProject'), action('Initialize local project','initializeProject'), action('Restore Git backup','restoreBackup'), action('Clone repository','clone'), action('Refresh','refresh'));
      if (model.selected) box.append(action('Project files','inventory'), action('Open project file','openConfig'), action('Add starter files','projectStarter'));
      appendResults(box);
      root.append(box);
      return;
    }
    if (!model.selected) { root.append(node('p','Open a folder containing a Git repository, then select it.','muted'),action('Refresh','refresh'),action('Clone repository','clone')); return; }
    if (section !== 'Source') {
      const box = node('section');
      box.append(node('h2', section));
      const actions = {
        PRs: [['Refresh pull requests','pullRequests']],
        CI: [['Recent runs','pipelines'], ['Run workflow','dispatch'], ['Self-hosted runners','runners'], ['Manage runners','runnerAdmin'], ['Monitor runner availability','runnerMonitoring'], ['Local runner service','runnerService'], ['Run local task','runTask'], ['Check CI contract','inspectCI'], ['Edit CI contract','editCI'], ['Generate workflow preview','generateWorkflow']],
        Releases: [['Refresh releases','releases'], ['Create draft release','createRelease'], ['Publish draft release','publishRelease'], ['Recover release from tag','recoverRelease'], ['Calculate next version','calculateVersion'], ['Preview manifest changes','syncManifests']],
        Issues: [['Refresh issues','issues'], ['New issue','createIssue']],
        Docs: [['Open documentation','docs'], ['Export Corral Markdown','exportDocs'], ['Generate documentation site','generateDocsSite'], ['Translate public documentation','translateDocs']],
        Security: [['Run diagnostics','diagnostics'], ['Scan tracked files for credentials','scanSecrets'], ['Store local secret','secret'], ['Import Corral vault','importVault'], ['Sync imported secret to GitHub','syncSecret']],
        Settings: [['Open settings','settings'], ['Import Corral settings','importSettings'], ['Back up Git history','backup'], ['Recent activity','activity'], ['Import legacy audit','importAudit'], ['Send audit journal','publishAudit'], ['GitHub teams and rulesets','collaboration'], ['Edit GitHub rules and team access','editGithubRules'], ['Default branch protection','branchProtection'], ['Protect GitHub release branches and tags','releaseProtection'], ['Forge administration','forgeAdmin'], ['Store forge token','forgeToken'], ['Project files','inventory'], ['Open project file','openConfig']],
      };
      for (const [label, type] of actions[section] || []) box.append(action(label, type));
      appendResults(box);
      root.append(box);
      return;
    }
    const s=model.state; if(!s)return;
    const card=node('section'); card.append(node('h2',s.branch||'Unknown branch'),node('p',s.conflict?'Git operation needs attention':s.ahead&&s.behind?'Diverged — manual review required':s.files.length?'Local changes':s.behind?'Update available':s.ahead?'Commits to publish':'No local changes','muted'),node('p',s.ahead+' ahead · '+s.behind+' behind')); root.append(card);
    const controls=node('div',null,'actions'); controls.append(action('Refresh','refresh'),action('Synchronize','sync'),action('Publish','publish'),action('Pull request','review'),action('Switch branch','switchBranch'),action('Clone','clone')); if (s.conflict) controls.append(action('Resolve in Source Control','openScm')); root.append(controls);
    const branch=node('input'); branch.placeholder='feat/my-feature'; branch.setAttribute('aria-label','New branch'); const branchbox=node('section'); branchbox.append(node('h2','New work branch'),branch); const start=action('Create branch','start'); start.onclick=()=>request('start',{name:branch.value}); branchbox.append(start);root.append(branchbox);
    const changes=node('section'); changes.append(node('h2','Changes ('+s.files.length+')')); const selected=picks;
    for(const f of s.files){const label=node('label',null,'file');const check=node('input');check.type='checkbox';check.checked=selected.has(f.path);check.onchange=()=>{for(const p of [f.path,f.original].filter(Boolean))check.checked?selected.add(p):selected.delete(p);};label.append(check,node('span',f.code,'muted'),node('span',f.path));label.append(action('Diff','diff',{file:f.path},'secondary'));changes.append(label);}
    const msg=node('textarea');msg.value=draft;msg.oninput=()=>{draft=msg.value;};msg.placeholder='Commit message';msg.setAttribute('aria-label','Commit message');const save=action('Commit selected files','save');save.onclick=()=>request('save',{message:msg.value,paths:[...selected]});changes.append(msg,save);root.append(changes);
  }
  function appendResults(box) {
    for (const result of results) {
      const row = node('article');
      const title = result.displayTitle || result.name || result.title || result.tagName;
      row.append(node('strong', title));
      const detail = [
        result.status, result.conclusion, result.tagName, result.detail,
        result.number ? '#' + result.number : '',
        typeof result.ok === 'boolean' ? (result.ok ? 'OK' : 'Needs attention') : '',
      ].filter(Boolean).join(' · ');
      if (detail) row.append(node('p', detail, 'muted'));
      if (section === 'CI' && result.databaseId && result.conclusion === 'failure') {
        row.append(action('Failed-step log', 'pipelineLog', { id: result.databaseId }));
      }
      if (result.url) {
        if (/^https:\/\//i.test(result.url)) {
          const link = node('a', 'View on forge');
          link.href = result.url;
          row.append(link);
        }
      }
      box.append(row);
    }
  }
  window.addEventListener('message',e=>{const m=e.data;if(m.type==='state'){model=m; if(model.state){const current=new Set(model.state.files.flatMap(f=>[f.path,f.original].filter(Boolean)));picks=new Set([...picks].filter(p=>current.has(p))); if(!model.state.files.length)draft='';}}else if(m.type==='error')error=m.message;else if(m.type==='results')results=m.data;else if(m.type==='idle')busy=false;render();});
  render();request('ready');
})();
