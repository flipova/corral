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
  for (const r of repos) if (!names.has(r.name)) problems.push(`${r.name} is in repos.txt but not in ${FILE} (corral ecosystem --fix)`);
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

/** Add missing fleet members without guessing dependencies or rewriting any existing row/comment. */
function addMissing(depsText, reposText) {
  const parsed = parse(depsText);
  if (parsed.problems.length) throw Error(parsed.problems.join('\n'));
  const listed = new Set(parsed.rows.map(r => r.name));
  const added = starter.repos(reposText).map(r => r.name).filter(n => !listed.has(n));
  if (!added.length) return { text: depsText, added };
  const eol = /\r\n/.test(depsText) ? '\r\n' : '\n';
  const sep = depsText && !depsText.endsWith('\n') ? eol : '';
  return { text: depsText + sep + added.join(eol) + eol, added };
}

/** Keep the dependency inventory aligned on fleet edits. Only remove explicitly removed repositories,
 * and never erase a dependency edge from a remaining repository. Unknown stale rows stay for review. */
function syncMembership(depsText, beforeRepos, afterRepos) {
  const parsed = parse(depsText);
  if (parsed.problems.length) throw Error(parsed.problems.join('\n'));
  const remaining = new Set(starter.repos(afterRepos).map(r => r.name));
  const removed = new Set(starter.repos(beforeRepos).map(r => r.name).filter(n => !remaining.has(n)));
  const rows = parsed.rows.filter(r => removed.has(r.name));
  const blockers = parsed.rows.filter(r => !removed.has(r.name))
    .flatMap(r => r.deps.filter(d => removed.has(d)).map(d => r.name + ' depends on ' + d));
  if (blockers.length) throw Error('Update ' + FILE + ' before removing repositories: ' + blockers.join('; '));
  const indexes = new Set(rows.map(r => r.line - 1));
  const eol = /\r\n/.test(depsText) ? '\r\n' : '\n';
  const text = indexes.size ? depsText.split(/\r?\n/).filter((_, i) => !indexes.has(i)).join(eol) : depsText;
  return { ...addMissing(text, afterRepos), removed: rows.map(r => r.name) };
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

/**
 * ECOSYSTEM.md: the release order, a Mermaid map and the table of the repositories. The map is drawn to be read, not
 * to list everything: one frame per wave (release from left to right), only the links that matter (a dependency
 * already reached through another one is implied and stays in the table), repositories of a wave that need exactly
 * the same ones share a frame that the links reach once. Sober: no theme is forced (the viewer's light or dark one
 * draws the text), outlined cards with no fill, thin grey lines. Each card opens its repository on the forge (click),
 * as do the lists and the table (target="_blank" where the viewer keeps it).
 */
function markdown(m, { title = 'Ecosystem' } = {}) {
  const id = (n) => 'r_' + n.replace(/[^A-Za-z0-9_]/g, '_');
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const by = Object.fromEntries(m.nodes.map((n) => [n.name, n]));
  const link = (n) => (by[n]?.url ? `<a href="${esc(by[n].url)}" target="_blank" rel="noopener">${esc(n)}</a>` : esc(n));
  const linked = m.nodes.filter((n) => !n.isolated);
  const deps = Object.fromEntries(linked.map((n) => [n.name, n.deps.filter((d) => by[d])]));
  const reach = (n, seen = new Set()) => { for (const d of deps[n] || []) if (!seen.has(d)) { seen.add(d); reach(d, seen); } return seen; };
  const direct = Object.fromEntries(linked.map((n) => [n.name, deps[n.name].filter((d) => !deps[n.name].some((o) => o !== d && reach(o).has(d)))]));
  // frames: leaves of one wave with the same direct dependencies (two or more)
  const groups = {};
  for (const n of linked) if (!n.dependents.length && direct[n.name].length) (groups[`${n.wave}|${[...direct[n.name]].sort().join(',')}`] ||= []).push(n.name);
  const frameOf = {};
  let fi = 0;
  const frames = Object.entries(groups).filter(([, l]) => l.length > 1).map(([k, members]) => { const f = { id: `f${++fi}`, wave: +k.split('|')[0], members, deps: direct[members[0]] }; for (const x of members) frameOf[x] = f; return f; });
  const kinds = [...new Set(frames.flatMap((f) => f.members.map((x) => by[x].kind)))];
  const frameTitle = (f) => (kinds.length ? [...new Set(f.members.map((x) => by[x].kind))].map((k) => ({ app: 'apps', site: 'sites', library: 'libraries', service: 'services', tool: 'tools', content: 'content' })[k] || 'repositories').join(' and ') : 'repositories');
  const card = (n) => `${id(n.name)}("\`${n.name}\n*${n.kind === 'other' ? 'repository' : n.kind}*\`")`;

  const out = [`# ${title}`, '', '<!-- written by corral ecosystem from repos.deps.txt: do not edit by hand -->', ''];
  out.push(`${linked.length} linked repositories in ${m.waves.length} waves${m.isolated.length ? `, ${m.isolated.length} not linked yet` : ''}. An arrow goes from a repository to the ones that need it: release from left to right, a wave after the previous one; the repositories of one wave can go side by side. The interactive map is [ecosystem/index.html](ecosystem/index.html).`, '');
  out.push('## Map', '', '```mermaid');
  // no theme: the viewer's own (light or dark) draws the text; only quiet lines and outlines are set
  out.push('%%{init: {"flowchart": {"curve": "basis", "nodeSpacing": 18, "rankSpacing": 64, "padding": 14, "diagramPadding": 8}}}%%');
  out.push('flowchart LR');
  // declared in the order of the drawn map (its sweeps keep crossings low): Mermaid keeps that order inside a rank
  const yOf = Object.fromEntries(layout(m).cards.map((c) => [c.name, c.y]));
  m.waves.forEach((w0, i) => {
    const w = [...w0].sort((a, b) => (yOf[a] ?? 0) - (yOf[b] ?? 0));
    out.push(`  subgraph w${i + 1}["Wave ${i + 1}"]`, '    direction TB');
    for (const f of frames.filter((x) => x.wave === i)) {
      out.push(`    subgraph ${f.id}["${frameTitle(f)}"]`, '      direction LR'); // LR stacks cards with no link between them
      for (const x of f.members) out.push('      ' + card(by[x]));
      out.push('    end');
    }
    for (const n of w.map((x) => by[x]).filter((n) => !frameOf[n.name])) out.push('    ' + card(n));
    out.push('  end');
  });
  const edges = new Set();
  for (const n of linked) for (const d of direct[n.name]) edges.add(`  ${frameOf[d] ? frameOf[d].id : id(d)} --> ${frameOf[n.name] ? frameOf[n.name].id : id(n.name)}`);
  out.push(...edges);
  out.push('  classDef repo fill:transparent,stroke:#8b949e,stroke-width:1px');
  out.push('  classDef wave fill:transparent,stroke:#8b949e,stroke-width:0.5px');
  out.push('  classDef frame fill:transparent,stroke:#8b949e,stroke-width:0.5px,stroke-dasharray:3 3');
  out.push(`  class ${m.waves.map((_, i) => `w${i + 1}`).join(',')} wave`);
  out.push('  linkStyle default stroke:#8b949e,stroke-width:1px');
  out.push(`  class ${linked.map((n) => id(n.name)).join(',')} repo`);
  if (frames.length) out.push(`  class ${frames.map((f) => f.id).join(',')} frame`);
  // each card opens its repository on the forge (GitHub draws the label as a link; _blank where the viewer allows it)
  for (const n of linked.filter((x) => x.url)) out.push(`  click ${id(n.name)} href "${n.url}" "${n.name}${n.note ? ': ' + n.note.replace(/"/g, "'") : ''}" _blank`);
  out.push('```', '');
  out.push('## Release order', '');
  m.waves.forEach((w, i) => out.push(`${i + 1}. ${w.map(link).join(', ')}`));
  if (m.isolated.length) out.push('', '## Not linked yet', '', 'In repos.txt, with no dependency in the ecosystem and nothing that needs them: they can be released at any time.', '', m.isolated.map(link).join(' · '));
  out.push('', '## Repositories', '', '| # | Repository | Kind | Needs | Needed by | Wave |', '| --- | --- | --- | --- | --- | --- |');
  for (const nd of m.nodes) out.push(`| ${nd.step} | ${link(nd.name)}${nd.enabled ? '' : ' (disabled)'} | ${nd.kind} | ${nd.deps.join(', ') || '·'} | ${nd.dependents.join(', ') || '·'} | ${nd.wave === null ? '·' : nd.wave + 1} |`);
  return out.join('\n') + '\n';
}

/**
 * The geometry of the map, computed once (here, not in the page): a layered drawing, one column per wave, kept quiet.
 *   - only the links that matter are drawn: a dependency already reached through another one (foundation, needed by
 *     flipova.frontend, which flipova.app needs) is implied, not drawn; it stays in the tooltip and in the tables
 *   - repositories of one wave that need exactly the same ones and that nothing needs (the apps and sites) share a
 *     frame: one link per dependency reaches the frame instead of one per card
 *   - a link that skips a wave gets a waypoint with a slot of its own in that column: no link runs under a card
 *   - the order inside each column is improved by sweeps (each one moves to the mean position of its neighbours)
 *   - links leave on the right, turn in the gap between two columns on a track of their own (one per sender, in the
 *     order of the senders, so they never overlap), and enter on the left; corners are rounded
 *   - the repositories with no link yet stand in a grid after the last wave
 */
function layout(m, { W = 216, H = 56, GAP = 14, LANE = 120, TOP = 46, LEFT = 24, PER = 8, PAD = 10 } = {}) {
  const linked = m.nodes.filter((n) => !n.isolated);
  const by = Object.fromEntries(m.nodes.map((n) => [n.name, n]));
  const deps = Object.fromEntries(linked.map((n) => [n.name, n.deps.filter((d) => by[d])]));
  const reach = (n, seen = new Set()) => { for (const d of deps[n] || []) if (!seen.has(d)) { seen.add(d); reach(d, seen); } return seen; };
  // transitive reduction: keep a dependency only when no other dependency already leads to it
  const direct = Object.fromEntries(linked.map((n) => [n.name, deps[n.name].filter((d) => !deps[n.name].some((o) => o !== d && reach(o).has(d)))]));
  // frames: leaves of one wave with the same direct dependencies
  const unitOf = {}; const units = {};
  for (const n of linked) {
    const key = !n.dependents.length && direct[n.name].length ? `${n.wave}|${[...direct[n.name]].sort().join(',')}` : n.name;
    (units[key] ||= { id: key, members: [], wave: n.wave }).members.push(n.name);
    unitOf[n.name] = key;
  }
  for (const u of Object.values(units)) if (u.members.length === 1 && u.id !== u.members[0]) { delete units[u.id]; units[u.members[0]] = { id: u.members[0], members: u.members, wave: u.wave }; unitOf[u.members[0]] = u.members[0]; }
  const cols = m.waves.map(() => []);
  for (const n of linked) { const u = units[unitOf[n.name]]; if (!cols[u.wave].includes(u.id)) cols[u.wave].push(u.id); }
  const pairs = [...new Set(linked.flatMap((n) => direct[n.name].map((d) => `${unitOf[d]}\u0000${unitOf[n.name]}`)))].map((k) => k.split('\u0000'));
  const chains = pairs.map(([a, b]) => {
    const ids = [a];
    for (let w = units[a].wave + 1; w < units[b].wave; w++) { const id = `\u00b7${a}>${b}@${w}`; cols[w].push(id); ids.push(id); }
    ids.push(b);
    return { from: a, to: b, ids };
  });
  const prev = new Map(); const next = new Map();
  const add = (map, k, v) => (map.get(k) || map.set(k, []).get(k)).push(v);
  for (const c of chains) for (let i = 0; i + 1 < c.ids.length; i++) { add(next, c.ids[i], c.ids[i + 1]); add(prev, c.ids[i + 1], c.ids[i]); }
  const rank = () => { const r = {}; cols.forEach((col) => col.forEach((id, i) => { r[id] = i; })); return r; };
  const crossings = () => {
    const r = rank(); let n = 0;
    for (let w = 0; w + 1 < cols.length; w++) {
      const segs = cols[w].flatMap((u) => (next.get(u) || []).map((v) => [r[u], r[v]]));
      for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) if ((segs[i][0] - segs[j][0]) * (segs[i][1] - segs[j][1]) < 0) n++;
    }
    return n;
  };
  let best = cols.map((c) => [...c]); let bestN = crossings();
  for (let sweep = 0; sweep < 16; sweep++) {
    const down = sweep % 2 === 0;
    const order = down ? cols.map((_, i) => i).slice(1) : cols.map((_, i) => i).slice(0, -1).reverse();
    for (const w of order) {
      const r = rank(); const near = down ? prev : next;
      const bary = (id) => { const ns = near.get(id) || []; return ns.length ? ns.reduce((acc, x) => acc + r[x], 0) / ns.length : r[id]; };
      cols[w].sort((x, y) => bary(x) - bary(y) || r[x] - r[y]);
    }
    const n = crossings();
    if (n < bestN) { bestN = n; best = cols.map((c) => [...c]); }
  }
  best.forEach((c, i) => { cols[i] = c; });
  const isWay = (id) => id.startsWith('\u00b7');
  const box = {}; const cards = []; const frames = [];
  let height = 0;
  cols.forEach((col, w) => {
    let y = TOP; const x = LEFT + w * (W + LANE);
    for (const id of col) {
      if (isWay(id)) { box[id] = { x, y, h: 16 }; y += 16 + GAP; continue; }
      const u = units[id];
      if (u.members.length > 1) {
        const h = u.members.length * (H + GAP) - GAP + PAD * 2;
        box[id] = { x: x - PAD, y, h, w: W + PAD * 2 };
        frames.push({ x: x - PAD, y, w: W + PAD * 2, h, members: u.members });
        u.members.forEach((n, i) => cards.push({ name: n, x, y: y + PAD + i * (H + GAP) }));
        y += h + GAP;
      } else {
        box[id] = { x, y, h: H };
        cards.push({ name: id, x, y });
        y += H + GAP;
      }
    }
    height = Math.max(height, y);
  });
  const titles = cols.map((_, w) => ({ x: LEFT + w * (W + LANE), y: 16, text: `Wave ${w + 1}` }));
  // the unlinked ones, in a grid under the waves (as many columns as waves, three at least)
  const across = Math.max(3, cols.length);
  const below = height + 30;
  if (m.isolated.length) titles.push({ x: LEFT, y: below - 4, text: 'Not linked yet' });
  m.isolated.forEach((n, i) => {
    const c = i % across; const r = Math.floor(i / across);
    cards.push({ name: n, x: LEFT + c * (W + LANE), y: below + 26 + r * (H + GAP) });
  });
  if (m.isolated.length) height = below + 26 + Math.ceil(m.isolated.length / across) * (H + GAP);
  const ncols = Math.max(cols.length, m.isolated.length ? across : 0);
  const right = (id) => (box[id].w ? box[id].x + box[id].w : box[id].x + W);
  const mid = (id) => box[id].y + box[id].h / 2;
  // a track per sender in each gap, in the order of the senders
  const track = {};
  for (let w = 0; w + 1 < cols.length; w++) {
    const senders = cols[w].filter((id) => (next.get(id) || []).length);
    const x0 = LEFT + w * (W + LANE) + W + PAD;
    const room = LANE - PAD * 2;
    senders.forEach((id, i) => { track[id] = x0 + (room * (i + 1)) / (senders.length + 1); });
  }
  const R = 8;
  const turn = (x, y1, y2) => {
    if (Math.abs(y2 - y1) < 1) return '';
    const sg = Math.sign(y2 - y1); const r = Math.min(R, Math.abs(y2 - y1) / 2);
    return ` H${(x - r).toFixed(1)} Q${x.toFixed(1)},${y1.toFixed(1)} ${x.toFixed(1)},${(y1 + sg * r).toFixed(1)} V${(y2 - sg * r).toFixed(1)} Q${x.toFixed(1)},${y2.toFixed(1)} ${(x + r).toFixed(1)},${y2.toFixed(1)}`;
  };
  // where each link enters: spread along the left side of its target, in the order of the links above it, so two
  // links never share the last stretch
  const entry = {};
  const into = {};
  for (const c of chains) { const last = c.ids[c.ids.length - 1]; (into[last] ||= []).push(c); }
  for (const [id, list] of Object.entries(into)) {
    const from = (c) => mid(c.ids[c.ids.length - 2]);
    list.sort((p, q) => from(p) - from(q));
    const top = box[id].y + (box[id].h > H ? PAD : 0); const h = box[id].h > H ? box[id].h - PAD * 2 : box[id].h;
    list.forEach((c, i) => { entry[c.ids.join('>')] = top + (h * (i + 1)) / (list.length + 1); });
  }
  const links = chains.map((c) => {
    let y = mid(c.ids[0]);
    let d = `M${right(c.ids[0]).toFixed(1)},${y.toFixed(1)}`;
    for (let i = 0; i + 1 < c.ids.length; i++) {
      const u = c.ids[i]; const v = c.ids[i + 1];
      const last = i + 2 === c.ids.length;
      const y2 = last ? entry[c.ids.join('>')] : mid(v);
      d += turn(track[u], y, y2);
      d += isWay(v) ? ` H${(box[v].x + W).toFixed(1)}` : ` H${box[v].x.toFixed(1)}`;
      y = y2;
    }
    return { from: units[c.from].members, to: units[c.to].members, d };
  });
  return { width: LEFT * 2 + Math.max(1, ncols) * (W + LANE) - LANE + PAD, height: height + 16, W, H, cards, frames, links, titles, crossings: bestN, implied: linked.reduce((acc, n) => acc + deps[n.name].length - direct[n.name].length, 0) };
}

/**
 * The HTML page, in the sober style of Flipova: a quiet ground, white cards with a hairline, the brand blue only for
 * what the reader points at. The map reads left to right in the order of release; each card opens its repository in
 * a new tab; pointing at a card lights what it needs and what needs it. The release order is listed beside it.
 * One file, no network, light and dark.
 */
function html(m, { title = 'Ecosystem' } = {}) {
  const g = layout(m);
  const by = Object.fromEntries(m.nodes.map((n) => [n.name, n]));
  const card = (c) => {
    const n = by[c.name];
    const attrs = n.url ? ` href="${esc(n.url)}" target="_blank" rel="noopener noreferrer"` : '';
    const meta = [`#${n.step}`, n.kind !== 'other' ? n.kind : '', n.deps.length ? `needs ${n.deps.length}` : '', n.enabled ? '' : 'disabled'].filter(Boolean).join(' · ');
    const tip = [n.deps.length ? `Needs: ${n.deps.join(', ')}` : 'Needs nothing in the ecosystem', n.dependents.length ? `Needed by: ${n.dependents.join(', ')}` : '', n.note].filter(Boolean).join('\n');
    return `<a class="card${n.enabled ? '' : ' off'}${n.isolated ? ' iso' : ''}" data-name="${esc(n.name)}" style="left:${c.x}px;top:${c.y}px"${attrs} title="${esc(tip)}"><strong>${esc(n.name)}</strong><small>${esc(meta)}</small></a>`;
  };
  const link = (n) => (by[n]?.url ? `<a href="${esc(by[n].url)}" target="_blank" rel="noopener noreferrer">${esc(n)}</a>` : esc(n));
  const rel = JSON.stringify(Object.fromEntries(m.nodes.map((n) => [n.name, { deps: n.deps, dependents: n.dependents }]))).replace(/</g, '\\u003c');
  let step = 0;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
:root{color-scheme:light dark;--ground:#fafafa;--card:#ffffff;--ink:#14161c;--muted:#5d6370;--line:#e6e7eb;--wire:#c9ccd3;--accent:#000091;--soft:rgba(0,0,145,.07)}
@media(prefers-color-scheme:dark){:root{--ground:#101114;--card:#17181d;--ink:#eceef2;--muted:#9aa0ad;--line:#262830;--wire:#3a3d47;--accent:#8c9cff;--soft:rgba(140,156,255,.12)}}
*{box-sizing:border-box}html,body{margin:0}body{background:var(--ground);color:var(--ink);font:14px/1.55 Inter,"Segoe UI",system-ui,-apple-system,sans-serif}
header{max-width:1440px;margin:0 auto;padding:36px 32px 12px}h1{margin:0 0 6px;font:700 28px/1.15 Lexend,Inter,system-ui,sans-serif;letter-spacing:-.02em}
header p{margin:0;color:var(--muted);max-width:70ch}
.layout{max-width:1440px;margin:0 auto;display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:20px;padding:16px 32px 48px}
@media(max-width:1000px){.layout{grid-template-columns:1fr}}
.board{overflow:auto;border:1px solid var(--line);border-radius:20px;background:var(--card)}
.stage{position:relative;width:${g.width}px;height:${g.height}px}
svg{position:absolute;inset:0;overflow:visible}path{fill:none;stroke:var(--wire);stroke-width:1.5;transition:stroke .15s,opacity .15s}
.title{position:absolute;font-size:12px;color:var(--muted)}.frame{position:absolute;border:1px solid var(--line);border-radius:18px;background:var(--ground)}
a.card{position:absolute;width:${g.W}px;height:${g.H}px;padding:9px 14px;border:1px solid var(--line);border-radius:14px;background:var(--card);color:var(--ink);text-decoration:none;
display:flex;flex-direction:column;justify-content:center;transition:border-color .15s,box-shadow .15s,opacity .15s}
a.card strong{font-weight:600;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}a.card small{color:var(--muted);font-size:12px}
a.card:hover,a.card:focus-visible{border-color:var(--accent);box-shadow:0 6px 20px rgba(20,22,28,.08);outline:none}
a.card.off{border-style:dashed}a.card.iso{background:transparent}
.lit-mode a.card:not(.lit){opacity:.3}.lit-mode path:not(.lit){opacity:.15}.lit-mode path.lit{stroke:var(--accent);stroke-width:2}.lit-mode a.card.lit{border-color:var(--accent);background:var(--soft)}
aside{display:flex;flex-direction:column;gap:16px}.panel{border:1px solid var(--line);border-radius:20px;background:var(--card);padding:18px 20px}
.panel h2{margin:0 0 10px;font:600 15px/1.3 Lexend,Inter,system-ui,sans-serif}.wave{font-size:12px;color:var(--muted);margin:12px 0 4px}.wave:first-of-type{margin-top:0}
ol{margin:0;padding-left:22px}li{margin:3px 0}.panel a{color:inherit;text-underline-offset:3px;text-decoration-color:var(--line)}.panel a:hover{color:var(--accent);text-decoration-color:currentColor}
.chips{display:flex;flex-wrap:wrap;gap:6px}.chips a,.chips span{padding:3px 10px;border:1px solid var(--line);border-radius:999px;font-size:12.5px;text-decoration:none}
</style></head><body>
<header><h1>${esc(title)}</h1><p>Read from repos.deps.txt. Left to right, the order of release: a wave goes after the one before it, its repositories side by side. Each card opens its repository in a new tab. A link already implied by another one is not drawn (see the tooltip); repositories that need the same ones share a frame.</p></header>
<div class="layout"><div class="board"><div class="stage" id="stage">
${g.frames.map((f) => `<div class="frame" style="left:${f.x}px;top:${f.y}px;width:${f.w}px;height:${f.h}px"></div>`).join('')}
<svg width="${g.width}" height="${g.height}" aria-hidden="true">${g.links.map((l) => `<path d="${l.d}" data-a="${esc(l.from.join(' '))}" data-b="${esc(l.to.join(' '))}"/>`).join('')}</svg>
${g.titles.filter((t) => t.text).map((t) => `<div class="title" style="left:${t.x}px;top:${t.y}px">${esc(t.text)}</div>`).join('\n')}
${g.cards.map(card).join('\n')}
</div></div>
<aside><div class="panel"><h2>Release order</h2>${m.waves.map((w, i) => `<div class="wave">Wave ${i + 1}</div><ol start="${step + 1}">${w.map((n) => { step++; return `<li>${link(n)}</li>`; }).join('')}</ol>`).join('')}</div></aside></div>
<script>
const R=${rel};const stage=document.getElementById('stage');
const walk=(n,k,s=new Set())=>{for(const x of (R[n]||{})[k]||[])if(!s.has(x)){s.add(x);walk(x,k,s);}return s;};
stage.addEventListener('mouseover',e=>{const c=e.target.closest('a.card');if(!c)return;const n=c.dataset.name;const lit=new Set([n,...walk(n,'deps'),...walk(n,'dependents')]);
stage.classList.add('lit-mode');stage.querySelectorAll('a.card').forEach(x=>x.classList.toggle('lit',lit.has(x.dataset.name)));const any=v=>v.split(' ').some(x=>lit.has(x));stage.querySelectorAll('path').forEach(p=>p.classList.toggle('lit',any(p.dataset.a)&&any(p.dataset.b)));});
stage.addEventListener('mouseleave',()=>{stage.classList.remove('lit-mode');stage.querySelectorAll('.lit').forEach(x=>x.classList.remove('lit'));});
</script></body></html>
`;
}

module.exports = { FILE, KINDS, parse, releaseOrder, check, addMissing, syncMembership, reorder, model, layout, markdown, html, urlOf };
