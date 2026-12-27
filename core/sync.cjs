'use strict';
/**
 * Two Corral on two devices, the same repositories: what each one has is brought to the other without ever losing
 * anything. Only git, for the branches as for the work not committed yet.
 *
 *  - `publish` writes what this device has under refs/corral/self/: its branches, and `work`, a commit of the working
 *    folder (what .gitignore leaves out stays out). Each `work` follows the last one of its branch, so that git itself
 *    finds what two devices have in common, and merges only what really changed on both.
 *  - The state of the other device arrives under refs/corral/peer/<id>/: in a bundle, device to device (`pack`, `unpack`),
 *    or through the forge (`viaForge`), in refs that are neither branches nor tags: no pipeline runs, nothing shows.
 *  - `integrate` changes this device only: a branch moves forward, never back nor sideways; the working folder receives
 *    the merge when it is clean. Anything else is a conflict: nothing is touched, and `resolve` does what was chosen.
 *  - Before the working folder or a branch in use changes, refs/corral/backup/ keeps what was there (the last 20).
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { commandEnvironment } = require('./git.cjs');

const ID = /^[a-z0-9][a-z0-9-]{7,63}$/, SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const SELF = 'refs/corral/self/', BIG = 20 * 1024 * 1024, BACKUPS = 20;
const ME = { GIT_AUTHOR_NAME: 'Corral', GIT_AUTHOR_EMAIL: 'sync@corral.invalid', GIT_COMMITTER_NAME: 'Corral', GIT_COMMITTER_EMAIL: 'sync@corral.invalid' };

function createSync({ gitPath = () => 'git' } = {}) {
  /** Runs git; { code, out, err }. `ok`: the codes that are answers, not failures. */
  function run(dir, args, { env, input, ok = [0], timeout = 300000 } = {}) {
    return new Promise((resolve, reject) => {
      const child = spawn(gitPath(), ['-c', 'core.quotepath=false', '-c', 'gc.auto=0', ...args], { cwd: dir, env: { ...commandEnvironment(), LC_ALL: 'C', ...env }, windowsHide: true });
      const out = [], err = []; const timer = setTimeout(() => child.kill(), timeout);
      child.stdout.on('data', d => out.push(d)); child.stderr.on('data', d => err.push(d));
      child.on('error', e => { clearTimeout(timer); reject(e); });
      child.on('close', code => { clearTimeout(timer); const r = { code, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') }; ok.includes(code) ? resolve(r) : reject(Object.assign(Error('git ' + args[0] + ': ' + ((r.err || r.out).trim().split('\n').slice(-3).join(' · ') || 'code ' + code)), { exitCode: code })); });
      child.stdin.on('error', () => {}); child.stdin.end(input);
    });
  }
  const text = async (dir, args, o) => (await run(dir, args, o)).out.trim();
  const refsOf = async (dir, prefix) => Object.fromEntries((await text(dir, ['for-each-ref', '--format=%(objectname) %(refname)', prefix])).split('\n').filter(Boolean).map(l => [l.slice(l.indexOf(' ') + 1 + prefix.length), l.slice(0, l.indexOf(' '))]));
  const updateRefs = (dir, lines) => (lines.length ? run(dir, ['update-ref', '--stdin'], { input: lines.join('\n') + '\n' }) : null);
  const within = (dir, a, b) => run(dir, ['merge-base', '--is-ancestor', a, b], { ok: [0, 1] }).then(r => r.code === 0);
  const treeOf = (dir, c) => text(dir, ['rev-parse', c + '^{tree}']);
  const gitDir = async dir => path.resolve(dir, await text(dir, ['rev-parse', '--git-dir']));
  /** What a `work` commit says of itself: the branch and the commit it stood on. */
  const metaOf = async (dir, c) => { const b = await text(dir, ['show', '-s', '--format=%B', c]); return { branch: /^Branch: (.+)$/m.exec(b)?.[1] || '', head: /^Head: ([0-9a-f]+)$/m.exec(b)?.[1] || '' }; };

  // one operation at a time in a repository
  const queue = new Map();
  const alone = fn => (dir, ...args) => { const last = queue.get(dir) || Promise.resolve(); const next = last.then(() => fn(dir, ...args)); const quiet = next.catch(() => {}); queue.set(dir, quiet); quiet.then(() => { if (queue.get(dir) === quiet) queue.delete(dir); }); return next; };

  /** Where the repository is: { branch, head, busy }. `busy`: a merge, a rebase… is under way, or no branch is checked out. */
  async function where(dir) {
    const branch = (await run(dir, ['symbolic-ref', '-q', '--short', 'HEAD'], { ok: [0, 1] })).out.trim();
    const head = (await run(dir, ['rev-parse', '-q', '--verify', 'HEAD^{commit}'], { ok: [0, 1] })).out.trim();
    const at = await gitDir(dir);
    const under = (await Promise.all(['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'index.lock'].map(f => fs.access(path.join(at, f)).then(() => f, () => '')))).filter(Boolean);
    return { branch, head, busy: !branch || !head || under.length > 0, at };
  }

  /** The tree of the working folder as it is, written from an index of its own: the one of the person is not touched. */
  async function snapshot(dir, at) {
    const index = path.join(at, 'corral-index-' + crypto.randomBytes(4).toString('hex')), env = { GIT_INDEX_FILE: index };
    try {
      // git trusts the size and the date of a file older than the index: a copy must not look younger than the original,
      // or a change of the same size made in the same second would be missed
      const st = await fs.stat(path.join(at, 'index')).catch(() => null);
      if (st) { await fs.copyFile(path.join(at, 'index'), index); const then = Math.floor(st.mtimeMs / 1000) - 1; await fs.utimes(index, then, then); }
      const extra = (await run(dir, ['ls-files', '-o', '-z', '--exclude-standard'], { env })).out.split('\0').filter(Boolean);
      const big = [];
      for (const f of extra) if ((await fs.lstat(path.join(dir, f)).catch(() => null))?.size > BIG) big.push(f);
      await run(dir, ['add', '-A', '--', '.', ...big.map(f => ':(top,exclude,literal)' + f)], { env: { ...env, GIT_LITERAL_PATHSPECS: '0' } });
      return { tree: await text(dir, ['write-tree'], { env }), big };
    } finally { await fs.rm(index, { force: true }); await fs.rm(index + '.lock', { force: true }); }
  }

  /** Writes the state of this device; { branch, head, busy, heads, work, big }. */
  async function publishNow(dir) {
    const w = await where(dir);
    const heads = await refsOf(dir, 'refs/heads/'), before = await refsOf(dir, SELF);
    const lines = [];
    for (const [b, sha] of Object.entries(heads)) if (before['heads/' + b] !== sha) lines.push('update ' + SELF + 'heads/' + b + ' ' + sha);
    for (const r of Object.keys(before)) if (r.startsWith('heads/') && !(r.slice(6) in heads)) lines.unshift('delete ' + SELF + r);
    let work = '', big = [];
    if (!w.busy) {
      const s = await snapshot(dir, w.at); big = s.big;
      const chain = 'refs/corral/chain/' + w.branch;
      const last = (await run(dir, ['rev-parse', '-q', '--verify', chain + '^{commit}'], { ok: [0, 1] })).out.trim();
      if (last && (await treeOf(dir, last)) === s.tree && (await metaOf(dir, last)).head === w.head) work = last;
      else {
        // nothing under way and nothing before: the same commit on every device, whatever the hour, so that they start from the same one
        const date = !last && s.tree === await treeOf(dir, w.head) ? await text(dir, ['show', '-s', '--format=%ct', w.head]) + ' +0000' : '';
        work = await commitWork(dir, s.tree, [last, w.head], w.branch, w.head, date); lines.push('update ' + chain + ' ' + work);
      }
      if (before.work !== work) lines.push('update ' + SELF + 'work ' + work);
    } else if (before.work) lines.push('delete ' + SELF + 'work');
    await updateRefs(dir, lines);
    return { ...w, heads, work, big };
  }
  const commitWork = (dir, tree, parents, branch, head, date = '') => text(dir, ['commit-tree', tree, ...[...new Set(parents.filter(Boolean))].flatMap(p => ['-p', p])], { env: date ? { ...ME, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : ME, input: 'corral: work in progress\n\nBranch: ' + branch + '\nHead: ' + head + '\n' });

  async function backup(dir, refs) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, 'Z') + '-' + crypto.randomBytes(2).toString('hex');
    await updateRefs(dir, Object.entries(refs).filter(([, sha]) => sha).map(([n, sha]) => 'update refs/corral/backup/' + stamp + '/' + n + ' ' + sha));
    const all = await refsOf(dir, 'refs/corral/backup/'), stamps = [...new Set(Object.keys(all).map(r => r.split('/')[0]))].sort();
    const old = new Set(stamps.slice(0, -BACKUPS));
    await updateRefs(dir, Object.keys(all).filter(r => old.has(r.split('/')[0])).map(r => 'delete refs/corral/backup/' + r));
    return stamp;
  }

  /** git writes over an ignored file without a word (a local .env that the other device tracks): it is said instead. */
  async function freeWay(dir, ours, tree) {
    const [added, gone] = await Promise.all(['A', 'D'].map(async f => (await run(dir, ['diff-tree', '-r', '-z', '--no-renames', '--name-only', '--diff-filter=' + f, ours, tree])).out.split('\0').filter(Boolean)));
    const leaves = new Set(gone), blocked = [];
    for (const f of added) {
      const parts = f.split('/');
      for (let i = 1; i <= parts.length; i++) {
        const at = parts.slice(0, i).join('/'), st = await fs.lstat(path.join(dir, at)).catch(() => null);
        if (!st) break;
        if (i < parts.length ? st.isDirectory() : false) continue;
        if (st.isDirectory() ? !(await run(dir, ['ls-files', '-o', '-z', '--', ':(top,literal)' + at])).out : leaves.has(at)) break;
        if (i === parts.length && st.isFile() && (await text(dir, ['hash-object', '--', path.join(dir, f)])) === (await text(dir, ['rev-parse', tree + ':' + f]))) break;
        blocked.push(at); break;
      }
    }
    if (blocked.length) throw Object.assign(Error('IN_THE_WAY ' + [...new Set(blocked)].slice(0, 8).join(', ')), { files: blocked });
  }

  /** Puts a tree in the working folder and moves the branch in use, when nothing changed since `me` was read. */
  async function apply(dir, me, tree, head) {
    const ours = await treeOf(dir, me.work);
    if ((await snapshot(dir, me.at)).tree !== ours) throw Error('CHANGED');
    if (tree !== ours) await freeWay(dir, ours, tree);
    await backup(dir, { work: me.work, ['heads/' + me.branch]: me.head });
    const index = path.join(me.at, 'corral-apply'), env = { GIT_INDEX_FILE: index };
    if (tree !== ours) {
      try {
        await run(dir, ['read-tree', ours], { env });
        await run(dir, ['update-index', '-q', '--refresh'], { env, ok: [0, 1] });
        // checks everything first, then writes
        await run(dir, ['read-tree', '-m', '-u', ours, tree], { env });
      } finally { await fs.rm(index, { force: true }); await fs.rm(index + '.lock', { force: true }); }
    }
    if (head !== me.head) await run(dir, ['update-ref', '-m', 'corral: sync', 'refs/heads/' + me.branch, head, me.head]);
    // what was staged goes back to "changed": the files are what matters
    await run(dir, ['read-tree', head]); await run(dir, ['update-index', '-q', '--refresh'], { ok: [0, 1] });
  }
  /** The merge of two commits: { tree, files } (files: in conflict, the tree then holds the markers). */
  async function mergeTrees(dir, a, b) {
    const r = await run(dir, ['merge-tree', '--write-tree', '--name-only', '--no-messages', a, b], { ok: [0, 1] }).catch(e => { throw /unknown option|usage:/i.test(e.message) ? Error('git 2.38 or later is needed to synchronize.') : e; });
    const [tree, ...files] = r.out.trim().split('\n');
    return { tree, files: r.code ? [...new Set(files.filter(Boolean))] : [] };
  }
  const keep = (dir, branch, work) => updateRefs(dir, ['update refs/corral/chain/' + branch + ' ' + work, 'update ' + SELF + 'work ' + work]);

  /**
   * Brings the state of another device into this one. Returns { changed, branches: [{ name, action }], work, conflicts }:
   * action created, forward, apart; work same, updated, merged, or why it was left; conflicts [{ kind, branch, files }].
   */
  async function integrateNow(dir, peer, { from = 'refs/corral/peer/' + peer + '/' } = {}) {
    if (!ID.test(peer)) throw Error('Unknown device.');
    const me = await publishNow(dir), theirs = await refsOf(dir, from), seen = await refsOf(dir, 'refs/corral/seen/' + peer + '/');
    const report = { changed: false, branch: me.branch, branches: [], work: 'same', conflicts: [], big: me.big };
    const elsewhere = new Set((await text(dir, ['worktree', 'list', '--porcelain'])).split('\n').filter(l => l.startsWith('branch refs/heads/')).map(l => l.slice(18)));
    const lines = [];
    for (const [ref, sha] of Object.entries(theirs)) {
      if (!ref.startsWith('heads/')) continue;
      const name = ref.slice(6), ours = me.heads[name];
      const met = seen[ref] === sha;
      if (name !== me.branch) {
        if (!ours) { if (!met) { lines.push('create refs/heads/' + name + ' ' + sha); report.branches.push({ name, action: 'created' }); } } // seen and gone: deleted here
        else if (ours !== sha && !elsewhere.has(name)) {
          if (await within(dir, ours, sha)) { lines.push('update refs/heads/' + name + ' ' + sha + ' ' + ours); report.branches.push({ name, action: 'forward' }); }
          else if (!await within(dir, sha, ours)) { if (met) report.branches.push({ name, action: 'apart' }); else report.conflicts.push({ kind: 'branch', branch: name, files: [] }); }
        }
      }
    }
    await updateRefs(dir, lines); report.changed = lines.length > 0;
    const inUse = theirs['heads/' + me.branch], work = theirs.work, meta = work ? await metaOf(dir, work) : null;
    if (me.busy) report.work = 'busy';
    else {
      let head = me.head, stop = false;
      if (inUse && inUse !== me.head) {
        if (await within(dir, me.head, inUse)) head = inUse;
        else if (!await within(dir, inUse, me.head)) { stop = true; if (seen['heads/' + me.branch] === inUse) report.branches.push({ name: me.branch, action: 'apart' }); else report.conflicts.push({ kind: 'branch', branch: me.branch, files: [] }); report.work = 'apart'; }
      }
      if (!stop) {
        // the work of the other device counts when it stands on the same branch; else only the commits do
        const other = meta?.branch === me.branch ? work : head !== me.head ? head : '';
        if (!other || await within(dir, other, me.work)) { if (meta && meta.branch !== me.branch) report.work = 'other branch'; }
        else {
          const m = await mergeTrees(dir, me.work, other);
          if (m.files.length) { report.work = 'conflict'; report.conflicts.push({ kind: 'work', branch: me.branch, files: m.files }); }
          else {
            const ours = await treeOf(dir, me.work);
            if (m.tree !== ours || head !== me.head) { await apply(dir, me, m.tree, head); report.changed = true; report.work = await within(dir, me.work, other) ? 'updated' : 'merged'; if (head !== me.head) report.branches.push({ name: me.branch, action: 'forward' }); }
            // the very commit of the other when it holds everything: both devices then stand on the same one
            const whole = meta?.branch === me.branch && meta.head === head && (await treeOf(dir, work)) === m.tree;
            if (whole && await within(dir, me.work, work)) await keep(dir, me.branch, work);
            else if (!whole || m.tree !== ours) await keep(dir, me.branch, await commitWork(dir, m.tree, [me.work, other, head], me.branch, head));
          }
        }
      }
    }
    await remember(dir, peer, theirs, report.conflicts);
    return report;
  }
  /** What was met of the other device, but for what still waits for a choice. */
  async function remember(dir, peer, theirs, conflicts = []) {
    const waits = new Set(conflicts.filter(c => c.kind === 'branch').map(c => 'heads/' + c.branch));
    const seen = await refsOf(dir, 'refs/corral/seen/' + peer + '/');
    await updateRefs(dir, [...Object.keys(seen).filter(r => !(r in theirs)).map(r => 'delete refs/corral/seen/' + peer + '/' + r), ...Object.entries(theirs).filter(([r, sha]) => r.startsWith('heads/') && !waits.has(r) && seen[r] !== sha).map(([r, sha]) => 'update refs/corral/seen/' + peer + '/' + r + ' ' + sha)]);
  }

  /**
   * The choice of the person for a conflict. kind branch: `merge` (a merge commit) or `apart` (each keeps its own, the
   * other one under <branch>-<name>); kind work: `mine`, `theirs` or `marks` (merged, with the usual markers to settle).
   */
  async function resolveNow(dir, peer, { kind, branch, how, name = 'other' }, { from = 'refs/corral/peer/' + peer + '/' } = {}) {
    if (!ID.test(peer)) throw Error('Unknown device.');
    const me = await publishNow(dir), theirs = await refsOf(dir, from);
    if (kind === 'branch') {
      const sha = theirs['heads/' + branch], ours = me.heads[branch];
      if (!sha || !ours) throw Error('This branch is no longer there.');
      if (how === 'apart') {
        const base = branch + '-' + (String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'other');
        let copy = base; for (let i = 2; copy in me.heads && me.heads[copy] !== sha; i++) copy = base + '-' + i;
        await updateRefs(dir, [...(copy in me.heads ? [] : ['create refs/heads/' + copy + ' ' + sha]), 'update refs/corral/seen/' + peer + '/heads/' + branch + ' ' + sha]);
        return { done: copy };
      }
      if (how !== 'merge') throw Error('Unknown choice.');
      const m = await mergeTrees(dir, ours, sha);
      if (m.files.length) throw Object.assign(Error('CONFLICT ' + m.files.join(', ')), { files: m.files });
      const commit = await text(dir, ['commit-tree', m.tree, '-p', ours, '-p', sha], { input: "Merge branch '" + branch + "' of " + name + '\n' });
      if (branch !== me.branch) await run(dir, ['update-ref', '-m', 'corral: merge', 'refs/heads/' + branch, commit, ours]);
      else {
        // the commits merge, then the work not committed on top of them
        const w = await mergeTrees(dir, me.work, commit);
        if (w.files.length) throw Object.assign(Error('CONFLICT ' + w.files.join(', ')), { files: w.files });
        await apply(dir, me, w.tree, commit); await keep(dir, branch, await commitWork(dir, w.tree, [me.work, commit], branch, commit));
      }
      return { done: commit };
    }
    if (me.busy || !theirs.work) throw Error('Nothing to choose any more.');
    const meta = await metaOf(dir, theirs.work);
    if (meta.branch !== me.branch) throw Error('The other device is on another branch now.');
    const inUse = theirs['heads/' + me.branch], head = inUse && await within(dir, me.head, inUse) ? inUse : me.head;
    const tree = how === 'mine' ? await treeOf(dir, me.work) : how === 'theirs' ? await treeOf(dir, theirs.work) : how === 'marks' ? (await mergeTrees(dir, me.work, theirs.work)).tree : '';
    if (!tree) throw Error('Unknown choice.');
    await apply(dir, me, tree, head);
    await keep(dir, me.branch, await commitWork(dir, tree, [me.work, theirs.work, head], me.branch, head));
    return { done: how };
  }

  // ---- device to device ----------------------------------------------------------------------------------------------
  const safeRefs = async (dir, map) => { const out = {}; for (const [r, sha] of Object.entries(map || {})) if (SHA.test(sha) && (r === 'work' || /^(heads|tags|remotes)\/[^\s~^:?*[\\]+$/.test(r)) && !/(^|\/)\.|\.\.|\.lock(\/|$)|\/\/|\/$|@\{/.test(r)) out[r] = sha; return out; };
  /** The commits this device has: what the other one need not send. */
  const have = async dir => [...new Set((await text(dir, ['for-each-ref', '--format=%(objectname) %(objecttype)'])).split('\n').filter(l => l.endsWith(' commit')).map(l => l.split(' ')[0]))].slice(0, 5000);
  /** The state of this device and a bundle of what the other one lacks: { refs, file } (file '' when it has everything). */
  async function packNow(dir, known, { all = false } = {}) {
    await publishNow(dir);
    const self = await refsOf(dir, SELF), refs = { ...self };
    for (const [n, sha] of Object.entries(await refsOf(dir, 'refs/tags/'))) refs['tags/' + n] = sha;
    if (all) for (const [n, sha] of Object.entries(await refsOf(dir, 'refs/remotes/origin/'))) if (n !== 'HEAD') refs['remotes/' + n] = sha;
    const main = all ? (await run(dir, ['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD'], { ok: [0, 1, 128] })).out.trim().replace(/^origin\//, '') : '';
    const names = [...new Set(Object.keys(refs).map(r => (r.startsWith('tags/') ? 'refs/' + r : r.startsWith('remotes/') ? 'refs/remotes/origin/' + r.slice(8) : SELF + r)))];
    if (!names.length) return { refs, file: '', main };
    const ask = (known || []).filter(s => SHA.test(s)).slice(0, 5000);
    const mine = ask.length ? (await text(dir, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], { input: ask.join('\n') + '\n' })).split('\n').filter(l => l.endsWith(' commit')).map(l => l.split(' ')[0]) : [];
    const spec = [...names, ...mine.map(s => '^' + s)].join('\n') + '\n';
    if (mine.length && !(await text(dir, ['rev-list', '--objects', '--max-count=1', '--stdin'], { input: spec }))) return { refs, file: '', main };
    const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'corral-sync-')), 'repo.bundle');
    // every ref is reachable, yet nothing new to send: git calls it an empty bundle
    const r = await run(dir, ['bundle', 'create', '--quiet', file, '--stdin'], { input: spec, ok: [0, 128] });
    if (r.code) { await fs.rm(path.dirname(file), { recursive: true, force: true }); if (/empty bundle/i.test(r.err)) return { refs, file: '', main }; throw Error('git bundle: ' + r.err.trim()); }
    return { refs, file, main };
  }
  /** Takes in what another device packed; its state is then under refs/corral/peer/<id>/. */
  async function unpackNow(dir, peer, { refs, file }) {
    if (!ID.test(peer)) throw Error('Unknown device.');
    if (file) await run(dir, ['bundle', 'unbundle', file]);
    const map = await safeRefs(dir, refs), prefix = 'refs/corral/peer/' + peer + '/', before = await refsOf(dir, prefix), tags = await refsOf(dir, 'refs/tags/');
    const lines = Object.keys(before).filter(r => !(r in map)).map(r => 'delete ' + prefix + r);
    for (const [r, sha] of Object.entries(map)) {
      if (r.startsWith('tags/')) { if (!(r.slice(5) in tags)) lines.push('create refs/' + r + ' ' + sha); } else if (!r.startsWith('remotes/') && before[r] !== sha) lines.push('update ' + prefix + r + ' ' + sha);
    }
    await updateRefs(dir, lines);
  }
  /** A new clone from a pack, with its branches, its work in progress and its origin. */
  async function cloneFrom(dir, peer, { refs, file, main = '' }, { origin = '', branch = '' } = {}) {
    if (await fs.access(dir).then(() => true, () => false) && (await fs.readdir(dir)).length) throw Error(path.basename(dir) + ': the folder is not empty.');
    await fs.mkdir(dir, { recursive: true });
    try {
      await run(dir, ['init', '-q']);
      if (origin) await run(dir, ['remote', 'add', 'origin', origin]);
      await unpackNow(dir, peer, { refs, file });
      const map = await safeRefs(dir, refs), heads = Object.entries(map).filter(([r]) => r.startsWith('heads/'));
      await updateRefs(dir, Object.entries(map).filter(([r]) => r.startsWith('remotes/')).map(([r, sha]) => 'update refs/remotes/origin/' + r.slice(8) + ' ' + sha));
      await updateRefs(dir, heads.map(([r, sha]) => 'create refs/' + r + ' ' + sha));
      const meta = map.work ? await metaOf(dir, map.work) : null, at = [meta?.branch, branch, 'main', 'master', heads[0]?.[0].slice(6)].find(b => b && map['heads/' + b]);
      if (at) { await run(dir, ['symbolic-ref', 'HEAD', 'refs/heads/' + at]); await run(dir, ['reset', '-q', '--hard']); }
      for (const [r] of heads) if (map['remotes/' + r.slice(6)]) { await run(dir, ['config', 'branch.' + r.slice(6) + '.remote', 'origin']); await run(dir, ['config', 'branch.' + r.slice(6) + '.merge', 'refs/' + r]); }
      // the default branch of origin, as the other device knows it, else asked to the forge
      if (main && map['remotes/' + main]) await run(dir, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/' + main]);
      else if (origin) await run(dir, ['remote', 'set-head', 'origin', '-a'], { ok: [0, 1, 128], timeout: 20000 }).catch(() => undefined);
      return await integrateNow(dir, peer);
    } catch (e) { await fs.rm(dir, { recursive: true, force: true }); throw e; }
  }

  // ---- through the forge -----------------------------------------------------------------------------------------------
  const FORGE = 'refs/corral/sync/';
  /** Gives this device's state to origin and takes those of the others: the ids met. */
  async function viaForgeNow(dir, self) {
    if (!ID.test(self)) throw Error('Unknown device.');
    await publishNow(dir);
    await run(dir, ['push', '-q', '--force', '--prune', '--no-verify', 'origin', SELF + '*:' + FORGE + self + '/*']);
    await run(dir, ['fetch', '-q', '--prune', '--no-tags', 'origin', '+' + FORGE + '*:refs/corral/forge/*']);
    return [...new Set(Object.keys(await refsOf(dir, 'refs/corral/forge/')).map(r => r.split('/')[0]))].filter(p => p !== self && ID.test(p));
  }
  /** Takes back from origin what the devices left there (`self`: only this one). */
  async function leaveForge(dir, self = '') {
    const refs = (await text(dir, ['ls-remote', 'origin', FORGE + (self ? self + '/' : '') + '*'])).split('\n').filter(Boolean).map(l => l.split('\t')[1]);
    for (let i = 0; i < refs.length; i += 200) await run(dir, ['push', '-q', '--no-verify', 'origin', ...refs.slice(i, i + 200).map(r => ':' + r)]);
    return refs.length;
  }

  return {
    text, publish: alone(publishNow), integrate: alone(integrateNow), resolve: alone(resolveNow), have, pack: alone(packNow), unpack: alone(unpackNow), clone: alone(cloneFrom), viaForge: alone(viaForgeNow), leaveForge: alone(leaveForge),
    fromForge: peer => ({ from: 'refs/corral/forge/' + peer + '/' }), origin: dir => run(dir, ['remote', 'get-url', 'origin'], { ok: [0, 2, 128] }).then(r => (r.code ? '' : r.out.trim())),
  };
}
/** The files git neither follows nor ignores. */
const loose = (git, dir) => new Promise((ok, no) => require('node:child_process').execFile(git, ['ls-files', '-o', '-z', '--exclude-standard'], { cwd: dir, maxBuffer: 64 * 1024 * 1024, windowsHide: true, env: commandEnvironment() }, (e, out) => (e ? no(e) : ok(String(out).split('\0').filter(Boolean)))));
module.exports = { createSync, ID, loose };
