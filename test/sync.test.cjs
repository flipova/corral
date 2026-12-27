'use strict';
// Two devices, the same repository: everything arrives, nothing is lost, and what cannot be decided waits.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createSync } = require('../core/sync.cjs');
const sync = createSync(), PC = 'computer-1111', TEL = 'phone-22222222';
const git = (dir, ...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', '-c', 'protocol.file.allow=always', ...a], { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, 'git ' + a.join(' ') + '\n' + r.stderr); return r.stdout.trim(); };
const read = (d, f) => fs.readFile(path.join(d, f), 'utf8').catch(() => null);
const write = async (d, f, text) => { await fs.mkdir(path.dirname(path.join(d, f)), { recursive: true }); await fs.writeFile(path.join(d, f), text); };

/** What the direct link does: `to` takes in the state of `from`. */
async function bring(from, id, to) { const p = await sync.pack(from, await sync.have(to)); await sync.unpack(to, id, p); if (p.file) await fs.rm(path.dirname(p.file), { recursive: true, force: true }); return sync.integrate(to, id); }
const both = async w => [await bring(w.pc, PC, w.tel), await bring(w.tel, TEL, w.pc)];
async function world(t, files = { 'a.txt': '1\n2\n3\n4\n5\n6\n7\n8\n9\n', 'b.txt': 'b\n', '.gitignore': 'secret.env\n' }) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-sync-test-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const pc = path.join(root, 'pc'), tel = path.join(root, 'tel'); await fs.mkdir(pc);
  git(pc, 'init', '-q'); for (const [f, x] of Object.entries(files)) await write(pc, f, x); git(pc, 'add', '-A'); git(pc, 'commit', '-qm', 'one'); git(pc, 'tag', 'v1');
  for (const d of [pc]) { git(d, 'config', 'user.name', 't'); git(d, 'config', 'user.email', 't@example.org'); git(d, 'config', 'commit.gpgsign', 'false'); }
  const w = { root, pc, tel }; const p = await sync.pack(pc, [], { all: true }); w.first = () => sync.clone(tel, PC, p, { origin: 'https://git.example.org/a/b.git' }).then(r => { git(tel, 'config', 'user.name', 't'); git(tel, 'config', 'user.email', 't@example.org'); return r; });
  return w;
}

test('the first copy: branches, tags, origin, and the work not committed; the ignored files stay home', async t => {
  const w = await world(t); git(w.pc, 'branch', 'side'); await write(w.pc, 'b.txt', 'being written\n'); await write(w.pc, 'new/é.txt', 'new\n'); await write(w.pc, 'secret.env', 'KEY=1\n');
  const p = await sync.pack(w.pc, [], { all: true }); await sync.clone(w.tel, PC, p, { origin: 'https://git.example.org/a/b.git' });
  assert.deepEqual([await read(w.tel, 'b.txt'), await read(w.tel, 'new/é.txt'), await read(w.tel, 'secret.env')], ['being written\n', 'new\n', null]);
  assert.equal(git(w.tel, 'status', '--porcelain'), git(w.pc, 'status', '--porcelain')); assert.match(git(w.tel, 'branch'), /side/); assert.equal(git(w.tel, 'tag'), 'v1'); assert.equal(git(w.tel, 'remote', 'get-url', 'origin'), 'https://git.example.org/a/b.git');
  const r = await bring(w.tel, TEL, w.pc); assert.deepEqual([r.changed, r.work, r.conflicts], [false, 'same', []], 'nothing to do the other way');
});

test('commits and changes on both sides meet; the same work ends on both', async t => {
  const w = await world(t); await w.first();
  await write(w.tel, 'a.txt', 'ONE\n2\n3\n4\n5\n6\n7\n8\n9\n'); git(w.tel, 'commit', '-qam', 'from the phone'); await write(w.tel, 'c.txt', 'phone\n');
  await write(w.pc, 'a.txt', '1\n2\n3\n4\n5\n6\n7\n8\nNINE\n'); // not committed
  const [a, b] = await both(w);
  assert.deepEqual([a.work, a.conflicts, b.conflicts], ['merged', [], []]); assert.equal(await read(w.tel, 'a.txt'), 'ONE\n2\n3\n4\n5\n6\n7\n8\nNINE\n');
  for (const f of ['a.txt', 'c.txt']) assert.equal(await read(w.pc, f), await read(w.tel, f), f);
  assert.equal(git(w.pc, 'rev-parse', 'HEAD'), git(w.tel, 'rev-parse', 'HEAD'), 'the commit arrived, the branch moved forward');
  assert.equal(git(w.pc, 'status', '--porcelain'), git(w.tel, 'status', '--porcelain')); assert.match(git(w.pc, 'status', '--porcelain'), /M a\.txt/);
  assert.equal(git(w.pc, 'log', '--oneline', '--branches').split('\n').length, 2, 'no commit of its own in the history');
  const again = await both(w); assert.deepEqual(again.map(r => r.changed), [false, false]);
  // a file deleted, another one renamed, then committed on the other side
  await fs.rm(path.join(w.pc, 'b.txt')); await fs.rename(path.join(w.pc, 'c.txt'), path.join(w.pc, 'd.txt')); await both(w);
  assert.deepEqual([await read(w.tel, 'b.txt'), await read(w.tel, 'c.txt'), await read(w.tel, 'd.txt')], [null, null, 'phone\n']);
  git(w.tel, 'add', '-A'); git(w.tel, 'commit', '-qm', 'all of it'); await both(w);
  assert.equal(git(w.pc, 'status', '--porcelain'), ''); assert.equal(git(w.pc, 'log', '-1', '--format=%s'), 'all of it');
});

test('the same line on both sides: nothing moves until a choice, and each choice does what it says', async t => {
  for (const how of ['mine', 'theirs', 'marks']) {
    const w = await world(t); await w.first(); await write(w.pc, 'b.txt', 'computer\n'); await write(w.tel, 'b.txt', 'phone\n'); await write(w.tel, 'free.txt', 'x\n');
    const r = await bring(w.pc, PC, w.tel); assert.deepEqual([r.changed, r.work, r.conflicts], [false, 'conflict', [{ kind: 'work', branch: 'main', files: ['b.txt'] }]]); assert.equal(await read(w.tel, 'b.txt'), 'phone\n');
    await sync.resolve(w.tel, PC, { kind: 'work', branch: 'main', how });
    const text = await read(w.tel, 'b.txt'); if (how === 'marks') assert.match(text, /<{7}[\s\S]*phone[\s\S]*={7}[\s\S]*computer[\s\S]*>{7}/); else assert.equal(text, how === 'mine' ? 'phone\n' : 'computer\n');
    if (how === 'marks') await write(w.tel, 'b.txt', 'settled\n');
    const end = await both(w); assert.deepEqual(end.flatMap(x => x.conflicts), []); assert.equal(await read(w.pc, 'b.txt'), await read(w.tel, 'b.txt'));
    const kept = git(w.tel, 'for-each-ref', '--format=%(refname)', 'refs/corral/backup').split('\n').find(x => x.endsWith('/work')); assert.equal(git(w.tel, 'show', kept + ':b.txt'), 'phone', 'what was there is kept');
  }
});

test('commits on both sides of a branch: a merge or a branch apart, never a rewrite', async t => {
  const w = await world(t); await w.first();
  await write(w.pc, 'p.txt', 'p\n'); git(w.pc, 'add', '-A'); git(w.pc, 'commit', '-qm', 'pc'); await write(w.tel, 'q.txt', 'q\n'); git(w.tel, 'add', '-A'); git(w.tel, 'commit', '-qm', 'tel'); await write(w.tel, 'b.txt', 'open\n');
  const before = git(w.tel, 'rev-parse', 'HEAD'); const r = await bring(w.pc, PC, w.tel);
  assert.deepEqual([r.changed, r.work, r.conflicts.map(c => c.kind + c.branch)], [false, 'apart', ['branchmain']]); assert.equal(git(w.tel, 'rev-parse', 'HEAD'), before);
  await sync.resolve(w.tel, PC, { kind: 'branch', branch: 'main', how: 'merge', name: 'pc' });
  assert.equal(git(w.tel, 'log', '-1', '--format=%P').split(' ')[0], before); assert.deepEqual([await read(w.tel, 'p.txt'), await read(w.tel, 'b.txt')], ['p\n', 'open\n']); assert.match(git(w.tel, 'status', '--porcelain'), /^M b\.txt$/);
  await both(w); assert.equal(git(w.pc, 'rev-parse', 'HEAD'), git(w.tel, 'rev-parse', 'HEAD')); assert.equal(await read(w.pc, 'b.txt'), 'open\n');
  // apart
  const x = await world(t); await x.first(); await write(x.pc, 'b.txt', 'pc\n'); git(x.pc, 'commit', '-qam', 'pc'); await write(x.tel, 'b.txt', 'tel\n'); git(x.tel, 'commit', '-qam', 'tel');
  await bring(x.pc, PC, x.tel); await assert.rejects(sync.resolve(x.tel, PC, { kind: 'branch', branch: 'main', how: 'merge' }), /CONFLICT b\.txt/);
  assert.equal((await sync.resolve(x.tel, PC, { kind: 'branch', branch: 'main', how: 'apart', name: 'PC de Paul' })).done, 'main-pc-de-paul');
  const after = await bring(x.pc, PC, x.tel); assert.deepEqual([after.conflicts, after.branches], [[], [{ name: 'main', action: 'apart' }]], 'not asked again for the same commits'); assert.equal(git(x.tel, 'show', 'main-pc-de-paul:b.txt'), 'pc');
});

test('other branches follow, a branch deleted here does not come back, and another branch in use keeps its work', async t => {
  const w = await world(t); git(w.pc, 'branch', 'old'); await w.first(); await both(w);
  git(w.pc, 'switch', '-qc', 'feat'); await write(w.pc, 'f.txt', 'f\n'); git(w.pc, 'add', '-A'); git(w.pc, 'commit', '-qm', 'f'); await write(w.pc, 'b.txt', 'on feat\n'); git(w.tel, 'branch', '-D', 'old');
  const r = await bring(w.pc, PC, w.tel); assert.deepEqual([r.work, r.branches], ['other branch', [{ name: 'feat', action: 'created' }]]); assert.equal(await read(w.tel, 'b.txt'), 'b\n'); assert.ok(!/old/.test(git(w.tel, 'branch')));
  git(w.tel, 'switch', '-q', 'feat'); await bring(w.pc, PC, w.tel); assert.equal(await read(w.tel, 'b.txt'), 'on feat\n');
});

test('a merge under way, a file in the way, a change during the operation: left as they are', async t => {
  const w = await world(t); await w.first();
  await write(w.pc, 'secret.env', 'x'); git(w.pc, 'add', '-f', 'secret.env'); git(w.pc, 'commit', '-qm', 'tracked now'); await write(w.tel, 'secret.env', 'MINE=1\n');
  await assert.rejects(bring(w.pc, PC, w.tel), /secret\.env/); assert.equal(await read(w.tel, 'secret.env'), 'MINE=1\n'); assert.equal(git(w.tel, 'status', '--porcelain'), '', 'nothing half done');
  const x = await world(t); await x.first(); await write(x.pc, 'b.txt', 'later\n'); await fs.writeFile(path.join(x.tel, '.git', 'MERGE_HEAD'), git(x.tel, 'rev-parse', 'HEAD') + '\n');
  assert.equal((await bring(x.pc, PC, x.tel)).work, 'busy'); assert.equal(await read(x.tel, 'b.txt'), 'b\n');
});

test('through the forge: refs that are neither branches nor tags, each device its own, and taken back', async t => {
  const w = await world(t); const forge = path.join(w.root, 'forge.git'); git(w.root, 'init', '-q', '--bare', forge); git(w.pc, 'remote', 'add', 'origin', forge); git(w.pc, 'push', '-q', 'origin', 'main');
  await w.first(); git(w.tel, 'remote', 'set-url', 'origin', forge);
  await write(w.tel, 'b.txt', 'from the train\n'); assert.deepEqual(await sync.viaForge(w.tel, TEL), []);
  assert.deepEqual(await sync.viaForge(w.pc, PC), [TEL]); const r = await sync.integrate(w.pc, TEL, sync.fromForge(TEL)); assert.equal(r.work, 'updated'); assert.equal(await read(w.pc, 'b.txt'), 'from the train\n');
  assert.equal(git(forge, 'for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/tags'), 'refs/heads/main'); assert.equal(git(forge, 'rev-parse', 'main'), git(w.pc, 'rev-parse', 'v1'));
  assert.ok(await sync.leaveForge(w.pc) > 0); assert.equal(git(forge, 'for-each-ref', 'refs/corral'), '');
});

test('names and commits sent by the other device are checked', async t => {
  const w = await world(t); await w.first(); const sha = git(w.tel, 'rev-parse', 'HEAD');
  await sync.unpack(w.tel, PC, { refs: { 'heads/ok': sha, 'heads/../../heads/main': sha, 'heads/a b': sha, 'other/x': sha, 'heads/x': 'HEAD', 'heads/y\nupdate refs/heads/main': sha }, file: '' });
  assert.deepEqual(git(w.tel, 'for-each-ref', '--format=%(refname)', 'refs/corral/peer').split('\n'), ['refs/corral/peer/' + PC + '/heads/ok']);
  await assert.rejects(sync.integrate(w.tel, '../x'), /Unknown device/);
});

test('many random rounds: what was written on one device is never lost', async t => {
  let seed = Number(process.env.SYNC_SEED) || 7; const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const lines = Array.from({ length: 40 }, (_, i) => 'l' + i); const w = await world(t, { 'a.txt': lines.join('\n') + '\n', 'z.txt': 'z\n' }); await w.first();
  const wrote = new Set(); let count = 0;
  for (let round = 0; round < (Number(process.env.SYNC_ROUNDS) || 25); round++) {
    // each device writes in its own half of the file: a merge is always possible
    for (const [d, half] of [[w.pc, 0], [w.tel, 20]]) for (let k = rnd(3); k > 0; k--) {
      const mark = 'm' + ++count; const cur = (await read(d, 'a.txt')).split('\n'); const at = half + rnd(18) + 1; wrote.delete(cur[at]); cur[at] = mark; wrote.add(mark); await write(d, 'a.txt', cur.join('\n'));
      if (!rnd(3)) await write(d, 'n' + count + '.txt', mark + '\n');
    }
    if (!rnd(3)) { const d = rnd(2) ? w.pc : w.tel; git(d, 'add', '-A'); if (git(d, 'status', '--porcelain')) git(d, 'commit', '-qm', 'c' + round); }
    const order = rnd(2) ? [[w.pc, PC, w.tel], [w.tel, TEL, w.pc]] : [[w.tel, TEL, w.pc], [w.pc, PC, w.tel]];
    for (const [from, id, to] of order) { const r = await bring(from, id, to); assert.deepEqual(r.conflicts, [], 'round ' + round); }
    if (rnd(2)) { const [from, id, to] = order[0]; await bring(from, id, to); }
  }
  for (let i = 0; i < 2; i++) await both(w);
  const [a, b] = [await read(w.pc, 'a.txt'), await read(w.tel, 'a.txt')]; assert.equal(a, b);
  for (const m of wrote) assert.ok(a.split('\n').includes(m), m + ' is missing');
  assert.equal(git(w.pc, 'rev-parse', 'HEAD'), git(w.tel, 'rev-parse', 'HEAD')); assert.equal(git(w.pc, 'status', '--porcelain'), git(w.tel, 'status', '--porcelain')); git(w.pc, 'fsck', '--connectivity-only');
});

test('two devices with nothing under way start from the same commit, whatever the hour', async t => {
  const w = await world(t); await w.first(); const own = async d => { for (const r of git(d, 'for-each-ref', '--format=%(refname)', 'refs/corral').split('\n').filter(Boolean)) git(d, 'update-ref', '-d', r); return (await sync.publish(d)).work; };
  const a = await own(w.pc); await new Promise(r => setTimeout(r, 1100)); assert.equal(await own(w.tel), a);
});
