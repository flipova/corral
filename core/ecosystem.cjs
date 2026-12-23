'use strict';
/**
 * The map of the ecosystem: which repository of the fleet needs which, read from repos.deps.txt beside repos.txt.
 *
 *   # one repository per line, in release order (each one after everything it needs)
 *   foundation [kind=library]
 *   flipova.frontend [deps=foundation] [kind=library]
 *   flipova.app [deps=flipova.frontend, flipova.backend] [kind=app]
 *   flipova.quiz                       a repository with no dependency in the ecosystem yet: listed all the same
 *
 * A line `forge: https://github.com/flipova` (before the repositories) says where the repositories are: each link is
 * <forge>/<name> (GitHub, GitLab, Gitea, Forgejo). Without it, the forge of corral.env or of the pipeline.
 *
 * Attributes, in brackets after the name: deps (names of the fleet, separated by commas), kind (library, service, app,
 * site, tool, content: the colour on the map), url (when the repository is not at <forge>/<org>/<name>), note.
 *
 * What this module does, with no I/O of its own: parse the file, check it against repos.txt (same repositories, known
 * dependencies, no cycle, each repository after its dependencies), compute the release order and its waves (what can be
 * released side by side), rewrite both files in that order, and draw the map (an HTML page with a link to each
 * repository, opened in a new tab, and a Markdown page with a Mermaid graph that the forges render).
 */
const starter = require('./starter.cjs');

const FILE = 'repos.deps.txt';
const KINDS = ['library', 'service', 'app', 'site', 'tool', 'content', 'other'];
const ATTR = /\[([a-z]+)\s*=\s*([^\]]*)\]/gi;

/** Parse repos.deps.txt: { header: [comment lines], rows: [{ name, deps, kind, url, note, line }], problems: [] }. */
function parse(text) {
  const header = [];
  const rows = [];
  const problems = [];
  let forge = '';
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    if (line.startsWith('#')) { if (!rows.length) header.push(raw); return; }
    const directive = /^forge\s*:\s*(\S+)$/i.exec(line);
    if (directive) {
      if (!/^https:\/\/[^\s/]+\/[^\s]+$/.test(directive[1])) problems.push(`line ${i + 1}: forge is an https address with the organization, e.g. https://github.com/flipova`);
      forge = directive[1].replace(/\/+$/, '');
      if (!rows.length) header.push(raw);
      return;
    }
    const name = line.split(/[\s[]/)[0];
    if (!/^[A-Za-z0-9._-]+$/.test(name)) { problems.push(`line ${i + 1}: "${name}" is not a repository name`); return; }
    const row = { name, deps: [], kind: '', url: '', note: '', line: i + 1 };
    for (const [, key, value] of line.slice(name.length).matchAll(ATTR)) {
      const k = key.toLowerCase();
      if (k === 'deps') row.deps = value.split(',').map((d) => d.trim()).filter(Boolean);
      else if (k === 'kind') row.kind = value.trim();
      else if (k === 'url') row.url = value.trim();
      else if (k === 'note') row.note = value.trim();
      else problems.push(`line ${i + 1}: unknown attribute "${key}" (deps, kind, url, note)`);
    }
    const rest = line.slice(name.length).replace(ATTR, '').trim();
    if (rest) problems.push(`line ${i + 1}: "${rest}" is not understood (attributes are [key=value])`);
    if (row.kind && !KINDS.includes(row.kind)) problems.push(`line ${i + 1}: kind "${row.kind}" is not one of ${KINDS.join(', ')}`);
    if (rows.some((r) => r.name === row.name)) problems.push(`line ${i + 1}: ${row.name} is listed twice`);
    rows.push(row);
  });
  return { header, rows, problems, forge };
}

/**
 * The release order: every repository after its dependencies, wave by wave. Wave 1 holds what needs nothing in the
 * ecosystem, wave n what needs only earlier waves (released side by side); inside a wave, the order of the file. The
 * repositories that nothing links to (no dependency, no dependent) close the list, in the order of the file.
 * Returns { order: [names], wave: { name: n (from 0) }, cycle: [names] } (cycle empty when there is none).
 */
function releaseOrder(rows) {
  const by = new Map(rows.map((r, i) => [r.name, { ...r, index: i }]));
  const dependents = new Map(rows.map((r) => [r.name, []]));
  for (const r of rows) for (const d of r.deps) if (dependents.has(d)) dependents.get(d).push(r.name);
  const linked = (n) => by.get(n).deps.some((d) => by.has(d)) || dependents.get(n).length > 0;
  const wave = {};
  const left = new Set(rows.map((r) => r.name));
  // longest path from the roots: a repository goes one wave after its latest dependency
  while (left.size) {
    const ready = [...left].filter((n) => by.get(n).deps.every((d) => !by.has(d) || !left.has(d)));
    if (!ready.length) return { order: [], wave, cycle: [...left] };
    for (const n of ready) {
      wave[n] = Math.max(0, ...by.get(n).deps.filter((d) => by.has(d)).map((d) => wave[d] + 1));
      left.delete(n);
    }
  }
  const order = rows
    .map((r) => r.name)
    .sort((a, b) => Number(linked(b)) - Number(linked(a)) || (linked(a) ? wave[a] - wave[b] : 0) || by.get(a).index - by.get(b).index);
  return { order, wave, cycle: [] };
}

/**
 * Check repos.deps.txt against repos.txt: problems (blocking) and warnings. Both files must list the same repositories,
 * every dependency must be a repository of the fleet, without a cycle, and each file must be in release order.
 */
function check(depsText, reposText) {
  const deps = parse(depsText);
  const repos = starter.repos(reposText).filter((r) => r.kind === 'repo');
  const problems = [...deps.problems];
  const names = new Set(deps.rows.map((r) => r.name));
  const fleet = new Set(repos.map((r) => r.name));
  for (const r of repos) if (!names.has(r.name)) problems.push(`${r.name} is in repos.txt but not in ${FILE}`);
  for (const r of deps.rows) if (!fleet.has(r.name)) problems.push(`${r.name} is in ${FILE} but not in repos.txt`);
  for (const r of deps.rows) for (const d of r.deps) {
    if (d === r.name) problems.push(`${r.name} depends on itself`);
    else if (!names.has(d)) problems.push(`${r.name} depends on ${d}, which is not a repository of the fleet`);
  }
  const { order, cycle } = releaseOrder(deps.rows);
  if (cycle.length) problems.push(`dependency cycle between: ${cycle.join(', ')}`);
  const warnings = [];
  if (!cycle.length) {
    const want = order.join('\n');
    if (deps.rows.map((r) => r.name).join('\n') !== want) warnings.push(`${FILE} is not in release order (corral ecosystem --fix)`);
    if (repos.map((r) => r.name).filter((n) => names.has(n)).join('\n') !== order.filter((n) => fleet.has(n)).join('\n')) warnings.push('repos.txt is not in the order of the dependencies (corral ecosystem --fix)');
  }
  return { deps, repos, problems, warnings, order: cycle.length ? [] : order };
}

/** Both files rewritten in release order: comments of the head kept, the state of repos.txt (# disabled) kept. */
function reorder(depsText, reposText) {
  const deps = parse(depsText);
  const { order, cycle } = releaseOrder(deps.rows);
  if (cycle.length) throw Error(`dependency cycle between: ${cycle.join(', ')}`);
  const by = new Map(deps.rows.map((r) => [r.name, r]));
  const width = Math.max(...deps.rows.map((r) => r.name.length), 10) + 2;
  const lineOf = (r) => {
    const attrs = [r.deps.length ? `[deps=${r.deps.join(', ')}]` : '', r.kind ? `[kind=${r.kind}]` : '', r.url ? `[url=${r.url}]` : '', r.note ? `[note=${r.note}]` : ''].filter(Boolean).join(' ');
    return attrs ? r.name.padEnd(width) + attrs : r.name;
  };
  const depsOut = [...deps.header, ...order.map((n) => lineOf(by.get(n)))].join('\n') + '\n';
  const lines = String(reposText || '').replace(/\r\n/g, '\n').split('\n');
  const rows = starter.repos(reposText).filter((r) => r.kind === 'repo');
  const head = [];
  for (const l of lines) { if (rows.some((r) => r.raw === l.trim())) break; if (l.trim()) head.push(l); }
  const rank = new Map(order.map((n, i) => [n, i]));
  const sorted = [...rows].sort((a, b) => (rank.get(a.name) ?? 1e9) - (rank.get(b.name) ?? 1e9) || a.index - b.index);
  const reposOut = [...head, ...sorted.map((r) => r.raw)].join('\n') + '\n';
  return { deps: depsOut, repos: reposOut, order };
}

/** The address of a repository on the forge: its url attribute, else <web>/<org>/<name> (GitHub, GitLab, Gitea, Forgejo). */
const urlOf = (row, forge) => row.url || (forge?.web && forge?.org ? `${forge.web.replace(/\/+$/, '')}/${forge.org}/${row.name}` : '');

/** Everything the drawings need: nodes with their wave, kind, state and address; edges; the waves in order. */
function model(depsText, reposText, fallbackForge) {
  const c = check(depsText, reposText);
  // the forge written in the file wins: the links are the same on every computer and in every pipeline
  const forge = c.deps.forge ? { web: c.deps.forge.replace(/\/[^/]+$/, ''), org: c.deps.forge.split('/').pop() } : fallbackForge;
  const enabled = new Map(c.repos.map((r) => [r.name, r.enabled]));
  const { order, wave } = releaseOrder(c.deps.rows);
  const by = new Map(c.deps.rows.map((r) => [r.name, r]));
  const dependents = new Map(c.deps.rows.map((r) => [r.name, c.deps.rows.filter((x) => x.deps.includes(r.name)).map((x) => x.name)]));
  const nodes = order.map((n, i) => {
    const r = by.get(n);
    const isolated = !r.deps.length && !dependents.get(n).length;
    return { name: n, step: i + 1, wave: isolated ? null : wave[n], kind: r.kind || 'other', deps: r.deps, dependents: dependents.get(n), enabled: enabled.get(n) !== false, url: urlOf(r, forge), note: r.note, isolated };
  });
  const waves = [];
  for (const nd of nodes) if (nd.wave !== null) (waves[nd.wave] ??= []).push(nd.name);
  return { nodes, edges: c.deps.rows.flatMap((r) => r.deps.filter((d) => by.has(d)).map((d) => [d, r.name])), waves, isolated: nodes.filter((n) => n.isolated).map((n) => n.name), problems: c.problems, warnings: c.warnings, forge: forge || null };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** The Markdown page: the release order by waves, a table with links, and a Mermaid graph (rendered by GitHub and GitLab). */
function markdown(m, { title = 'Ecosystem' } = {}) {
  const id = (n) => n.replace(/[^A-Za-z0-9_]/g, '_');
  const link = (n) => { const nd = m.nodes.find((x) => x.name === n); return nd?.url ? `[${n}](${nd.url})` : n; };
  const out = [`# ${title}`, '', '<!-- written by corral ecosystem from repos.deps.txt: do not edit by hand -->', ''];
  out.push('## Release order', '', 'Release each wave after the previous one; the repositories of one wave can go side by side.', '');
  m.waves.forEach((w, i) => out.push(`${i + 1}. ${w.map(link).join(', ')}`));
  if (m.isolated.length) out.push('', `No link in the ecosystem yet: ${m.isolated.map(link).join(', ')}.`);
  out.push('', '## Map', '', '```mermaid', 'flowchart LR');
  for (const nd of m.nodes.filter((n) => !n.isolated)) out.push(`  ${id(nd.name)}["${nd.name}"]`);
  for (const [a, b] of m.edges) out.push(`  ${id(a)} --> ${id(b)}`);
  if (m.isolated.length) {
    out.push('  subgraph unlinked["Not linked yet"]', '    direction TB');
    for (const n of m.isolated) out.push(`    ${id(n)}["${n}"]`);
    out.push('  end');
  }
  for (const nd of m.nodes.filter((n) => n.url)) out.push(`  click ${id(nd.name)} "${nd.url}" _blank`);
  out.push('```', '', '## Repositories', '', '| # | Repository | Kind | Needs | Needed by | Wave |', '| --- | --- | --- | --- | --- | --- |');
  for (const nd of m.nodes) out.push(`| ${nd.step} | ${link(nd.name)}${nd.enabled ? '' : ' (disabled)'} | ${nd.kind} | ${nd.deps.join(', ') || '·'} | ${nd.dependents.join(', ') || '·'} | ${nd.wave === null ? '·' : nd.wave + 1} |`);
  return out.join('\n') + '\n';
}

/**
 * The HTML page: a mind map laid out left to right by wave (what is released first on the left), each repository a card
 * that opens it on the forge in a new tab, the links drawn as curves; hovering a card lights what it needs and what needs
 * it. The order of release is listed beside it. One file, no network, light and dark.
 */
function html(m, { title = 'Ecosystem' } = {}) {
  const data = JSON.stringify({ nodes: m.nodes, edges: m.edges, waves: m.waves, isolated: m.isolated }).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
:root{color-scheme:light dark;--bg:#f7f7f9;--card:#fff;--fg:#1c1e24;--muted:#626876;--line:#dfe1e7;--edge:#b8bcc8;--hot:#000091;
--library:#3b5bdb;--service:#0b7a75;--app:#9c36b5;--site:#e8590c;--tool:#5c940d;--content:#c2255c;--other:#868e96}
@media(prefers-color-scheme:dark){:root{--bg:#121318;--card:#1b1d24;--fg:#e9eaee;--muted:#9aa0ad;--line:#2b2e38;--edge:#454a58;--hot:#8c9cff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
header{padding:24px 28px 8px}h1{margin:0 0 4px;font-size:22px}header p{margin:0;color:var(--muted)}
.layout{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:18px;padding:12px 28px 40px}
@media(max-width:980px){.layout{grid-template-columns:1fr}}
.board{position:relative;overflow:auto;border:1px solid var(--line);border-radius:16px;background:var(--card);min-height:320px}
.stage{position:relative}svg{position:absolute;inset:0;pointer-events:none}
.col-title{position:absolute;top:12px;font-size:12px;font-weight:600;color:var(--muted)}
a.node{position:absolute;display:block;width:200px;padding:9px 12px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--fg);text-decoration:none;
box-shadow:0 1px 2px rgba(0,0,0,.05);border-left:4px solid var(--k);transition:box-shadow .15s,transform .15s,opacity .15s}
a.node:hover,a.node:focus-visible{box-shadow:0 6px 18px rgba(0,0,0,.12);transform:translateY(-1px);outline:none}
a.node strong{display:block;font-size:13px;overflow-wrap:anywhere}a.node small{color:var(--muted);font-size:11.5px}
a.node.off{opacity:.55;border-style:dashed}a.node.iso-node{border-left-color:var(--line)}.dim a.node:not(.lit){opacity:.28}.dim path:not(.lit){opacity:.12}
path{fill:none;stroke:var(--edge);stroke-width:1.6}path.lit{stroke:var(--hot);stroke-width:2.4}
aside{display:flex;flex-direction:column;gap:14px}.panel{border:1px solid var(--line);border-radius:16px;background:var(--card);padding:14px 16px}
.panel h2{margin:0 0 8px;font-size:14px}ol{margin:0;padding-left:20px}ol li{margin:3px 0}ol a,.iso a{color:inherit}
.wave{color:var(--muted);font-size:12px;margin:10px 0 2px}.iso{display:flex;flex-wrap:wrap;gap:6px}
.iso a{display:inline-block;padding:3px 9px;border:1px solid var(--line);border-radius:999px;text-decoration:none;font-size:12.5px}
.legend{display:flex;flex-wrap:wrap;gap:10px;font-size:12px;color:var(--muted)}.legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:4px;vertical-align:-1px}
</style></head><body>
<header><h1>${esc(title)}</h1><p>Read from repos.deps.txt. Left to right: the order of release. Each card opens its repository in a new tab.</p></header>
<div class="layout"><div class="board"><div class="stage" id="stage"><svg id="edges"></svg></div></div>
<aside><div class="panel"><h2>Release order</h2><div id="order"></div></div>
<div class="panel"><h2>Not linked yet</h2><div class="iso" id="iso"></div></div>
<div class="panel"><h2>Kinds</h2><div class="legend" id="legend"></div></div></aside></div>
<script>
const M=${data};const W=200,H=58,GX=80,GY=16,TOP=44,LEFT=20;
const stage=document.getElementById('stage'),svg=document.getElementById('edges');
const pos={};const cols=M.waves;let height=0;
cols.forEach((names,c)=>{const t=document.createElement('div');t.className='col-title';t.style.left=(LEFT+c*(W+GX))+'px';t.textContent='Wave '+(c+1);stage.appendChild(t);
names.forEach((n,r)=>{pos[n]={x:LEFT+c*(W+GX),y:TOP+r*(H+GY)};height=Math.max(height,TOP+(r+1)*(H+GY));});});
// the repositories with no link yet: on the board too, in columns of 8 after the last wave
const PER=8;M.isolated.forEach((n,i)=>{const c=cols.length+Math.floor(i/PER),r=i%PER;if(r===0){const t=document.createElement('div');t.className='col-title';t.style.left=(LEFT+c*(W+GX))+'px';t.textContent=i===0?'Not linked yet':'';stage.appendChild(t);}
pos[n]={x:LEFT+c*(W+GX),y:TOP+r*(H+GY)};height=Math.max(height,TOP+(r+1)*(H+GY));});
const ncols=cols.length+Math.ceil(M.isolated.length/PER);
const byName=Object.fromEntries(M.nodes.map(n=>[n.name,n]));
const link=(nd,el)=>{if(nd.url){el.href=nd.url;el.target='_blank';el.rel='noopener noreferrer';}return el;};
for(const n of Object.keys(pos)){const nd=byName[n];const a=link(nd,document.createElement('a'));a.className='node'+(nd.enabled?'':' off');a.dataset.name=n;
a.style.cssText='left:'+pos[n].x+'px;top:'+pos[n].y+'px;--k:var(--'+nd.kind+')';
a.innerHTML='<strong></strong><small></small>';if(nd.isolated)a.classList.add('iso-node');a.firstChild.textContent=n;a.lastChild.textContent='#'+nd.step+' · '+nd.kind+(nd.deps.length?' · needs '+nd.deps.length:'')+(nd.enabled?'':' · disabled');
a.title=(nd.deps.length?'Needs: '+nd.deps.join(', '):'Needs nothing')+'\\n'+(nd.dependents.length?'Needed by: '+nd.dependents.join(', '):'Needed by nothing')+(nd.note?'\\n'+nd.note:'');stage.appendChild(a);}
const width=LEFT*2+Math.max(1,ncols)*(W+GX)-GX;stage.style.width=width+'px';stage.style.height=(height+20)+'px';svg.setAttribute('width',width);svg.setAttribute('height',height+20);
const paths=M.edges.map(([a,b])=>{const p=document.createElementNS('http://www.w3.org/2000/svg','path');const s=pos[a],e=pos[b];if(!s||!e)return null;
const x1=s.x+W,y1=s.y+H/2,x2=e.x,y2=e.y+H/2,dx=Math.max(40,(x2-x1)/2);p.setAttribute('d','M'+x1+','+y1+' C'+(x1+dx)+','+y1+' '+(x2-dx)+','+y2+' '+x2+','+y2);p.dataset.a=a;p.dataset.b=b;svg.appendChild(p);return p;}).filter(Boolean);
const up=(n,s=new Set())=>{for(const d of byName[n].deps)if(!s.has(d)){s.add(d);up(d,s);}return s;};const down=(n,s=new Set())=>{for(const d of byName[n].dependents)if(!s.has(d)){s.add(d);down(d,s);}return s;};
stage.addEventListener('mouseover',e=>{const a=e.target.closest('a.node');if(!a)return;const n=a.dataset.name;const lit=new Set([n,...up(n),...down(n)]);
stage.classList.add('dim');stage.querySelectorAll('a.node').forEach(x=>x.classList.toggle('lit',lit.has(x.dataset.name)));paths.forEach(p=>p.classList.toggle('lit',lit.has(p.dataset.a)&&lit.has(p.dataset.b)));});
stage.addEventListener('mouseleave',()=>{stage.classList.remove('dim');stage.querySelectorAll('.lit').forEach(x=>x.classList.remove('lit'));});
const order=document.getElementById('order');cols.forEach((names,c)=>{const h=document.createElement('div');h.className='wave';h.textContent='Wave '+(c+1);order.appendChild(h);
const ol=document.createElement('ol');ol.start=byName[names[0]].step;names.forEach(n=>{const li=document.createElement('li');const a=link(byName[n],document.createElement('a'));a.textContent=n;li.appendChild(a);ol.appendChild(li);});order.appendChild(ol);});
const iso=document.getElementById('iso');M.isolated.forEach(n=>{const a=link(byName[n],document.createElement('a'));a.textContent=n;iso.appendChild(a);});if(!M.isolated.length)iso.textContent='·';
const kinds=[...new Set(M.nodes.map(n=>n.kind))];document.getElementById('legend').innerHTML=kinds.map(k=>'<span><i style="background:var(--'+k+')"></i>'+k+'</span>').join('');
</script></body></html>
`;
}

module.exports = { FILE, KINDS, parse, releaseOrder, check, reorder, model, markdown, html, urlOf };
