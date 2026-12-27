'use strict';
// The template of the vault decides: where each key goes, what is sent, what is deleted, what is left alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { vscode, context } = require('./helpers/vscode-mock.cjs');
const { bench } = require('./helpers/forge-bench.cjs');
const { refsOf } = require('../core/vaultplan.cjs');
const T = require('../core/vaulttemplate.cjs');
const environments = require('../core/environments.cjs');

// the pipeline runs every file in one process: the environments of another one do not count here
const alone = () => environments.use(() => '');

const S = (place, more = {}) => ({ envs: ['staging', 'prod'], secret: true, place, ...more }), V = (place, more) => ({ ...S(place, more), secret: false });
const read = t => T.read(JSON.stringify(t));
const rows = byEnv => Object.fromEntries(Object.entries(byEnv).map(([e, o]) => [e, Object.entries(o).map(([key, value]) => ({ key, value }))]));
const F = (key, at = '', kind = 'secret', value) => ({ key, kind, level: at === 'dependabot' || at === 'organization' ? at : at ? 'environment' : 'repository', environment: ['dependabot', 'organization'].includes(at) ? '' : at, value, updated: '2026-01-01' });
const cells = r => Object.fromEntries(r.cells.map(c => [c.environment || c.level, c.state])), short = l => l.map(x => x.key + '@' + (x.environment || x.level)).sort();

test('what the template says is what each publication sends, whatever the pipelines read', () => {
  alone();
  const template = read({ shared: { ORG: S('repository', { from: 'prod', dependabot: ['api'], repos: ['api'] }), OTHER: S('environment', { repos: ['site'] }) }, repos: { api: { DEPLOY: S('environment'), URL: V('both', { from: 'staging' }), LOCAL: S('vault'), LEFT: S('environment') } } });
  const values = rows({ dev: { DEPLOY: 'd' }, staging: { ORG: 'o1', DEPLOY: 's', URL: 'us', LOCAL: 'x' }, prod: { ORG: 'o2', DEPLOY: 'p', URL: 'up', LOCAL: 'y' } });
  const of = env => T.plan({ template, repo: 'api', rows: values, env }), names = p => p.entries.map(e => `${e.key}@${e.environment || e.level}=${e.value}${e.dependabot ? '+dep' : ''}`).sort();
  assert.deepEqual(names(of('staging')), ['DEPLOY@staging=s', 'URL@repository=us', 'URL@staging=us']); assert.deepEqual(names(of('prod')), ['DEPLOY@production=p', 'ORG@repository=o2+dep', 'URL@production=up']);
  assert.deepEqual(names(of('dev')), []); assert.deepEqual(of('prod').missing.map(m => m.key), ['LEFT']); assert.deepEqual(of('staging').held, [{ key: 'ORG', from: 'prod' }]);
  assert.deepEqual(T.plan({ template, repo: 'site', rows: values, env: 'prod' }).missing.map(m => m.key), ['OTHER'], 'a shared key goes to the repositories it names');
  assert.equal(T.governs(read({ shared: { A: { envs: ['prod'] } }, repos: {} })), false, 'a template without places governs nothing');
  for (const [bad, why] of [[{ shared: { A: { place: 'moon' } } }, /shared · A: place/], [{ repos: { api: { A: { place: 'organization' } } } }, /shared keys/], [{ shared: { A: { place: 'both', from: 'qa' } } }, /from is one of/]]) assert.throws(() => read(bad), why);
});

test('the three side by side, and the steps back: exceptions stay, the only copy of a value too', () => {
  alone();
  const template = read({ shared: {}, repos: { api: { DEPLOY: S('environment'), URL: V('repository'), GONE: S('vault'), EMPTY: S('repository'), OPT: S('repository', { optional: true }), TWO: V('repository') } } });
  const found = [F('DEPLOY', 'staging'), F('DEPLOY'), F('URL', '', 'variable', 'old'), F('GONE'), F('EMPTY'), F('EMPTY', 'staging'), F('OLD'), F('CORRAL_RUNS_ON', '', 'variable'), F('NODE_VERSION', '', 'variable'), F('URL', 'organization', 'variable', 'x')];
  const list = T.review({ template, repo: 'api', rows: rows({ staging: { DEPLOY: 's', URL: 'u', TWO: 'a' }, prod: { DEPLOY: 'p', URL: 'u', TWO: 'b', GONE: 'g' } }), found }), of = k => cells(list.find(r => r.key === k));
  assert.deepEqual(of('DEPLOY'), { staging: 'ok', production: 'missing', repository: 'extra' }); assert.deepEqual(of('URL'), { repository: 'different' }); assert.deepEqual(of('GONE'), { repository: 'extra' });
  assert.deepEqual(of('EMPTY'), { repository: 'empty', staging: 'extra' }); assert.deepEqual(of('TWO'), { repository: 'choose' }); assert.deepEqual([of('CORRAL_RUNS_ON'), of('NODE_VERSION'), of('OLD')], [{ repository: 'kept' }, { repository: 'kept' }, { repository: 'extra' }]);
  const s = T.steps(list);
  assert.deepEqual(short(s.send), ['DEPLOY@production', 'DEPLOY@staging', 'URL@repository']); assert.deepEqual(short(s.remove), ['DEPLOY@repository', 'GONE@repository', 'OLD@repository']);
  assert.deepEqual([s.fill, s.choose, s.remove.filter(x => x.lost).map(x => x.key)], [['EMPTY'], ['TWO'], ['OLD']], 'a key without a value in the vault is left as it is, copies included');
  const all = T.steps(list, { reset: true }); assert.deepEqual(short(all.remove), ['DEPLOY@repository', 'DEPLOY@staging', 'GONE@repository', 'OLD@repository', 'URL@repository']); assert.deepEqual(short(all.send), short(s.send));
  assert.deepEqual(short(T.steps(list, { keys: ['OLD', 'NODE_VERSION'] }).remove), ['OLD@repository'], 'an exception asked for by name stays too');
  const mine = read({ shared: {}, repos: { api: { DEPLOY: S('environment') } }, keep: { 'MY_*': 'why' } }); assert.deepEqual([!!T.keptBy(mine, 'MY_KEY'), T.keptBy(mine, 'NODE_VERSION')], [true, null], 'a list replaces the one of Corral');
});

test('a template without places is described once from the pipelines, and what is written stays', () => {
  alone();
  const refs = { api: refsOf({ workflows: ["jobs:\n  a:\n    steps:\n      - run: ${{ secrets.ORG }} ${{ vars.URL }}\n  b:\n    environment: production\n    steps:\n      - run: ${{ secrets.DEPLOY }} ${{ vars.URL }}\n"], dependabot: 'token: ${{ secrets.ORG }}' }), site: {} };
  const t = { shared: { ORG: { envs: ['staging', 'prod'], secret: true } }, repos: { api: { URL: { envs: ['staging', 'prod'] }, DEPLOY: { envs: ['prod'], secret: true, place: 'both' }, LOCAL: { envs: ['dev'] } }, absent: { X: {} } } };
  assert.equal(T.describe(t, refs, (r, k) => (k === 'URL' ? { staging: 'a', prod: 'b' } : {})), 3);
  assert.deepEqual([t.shared.ORG.place, t.shared.ORG.from, t.shared.ORG.repos, t.shared.ORG.dependabot], ['repository', 'prod', ['api'], true]); assert.deepEqual([t.repos.api.URL.place, t.repos.api.URL.from, t.repos.api.DEPLOY.place, t.repos.api.LOCAL.place, t.repos.absent.X.place], ['both', 'staging', 'both', 'vault', undefined]);
  assert.ok(t.keep.CORRAL_RUNS_ON);
});

test('in Corral: the forge brought to the template in one confirmation, rebuilt with the name typed, exceptions written', async t => {
  const b = await bench(t); context.globalStorageUri = { fsPath: path.join(b.st, '..', 'storage') }; t.after(() => { delete context.globalStorageUri; });
  const dir = path.join(b.st, 'plugins', 'tpl'), file = path.join(b.st, T.FILE); await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'corral-plugin.json'), JSON.stringify({ id: 'tpl', name: 'Tpl', version: '1.0.0', description: 'x', author: 'x', main: 'index.cjs', engines: { corral: '>=3.0.0' }, permissions: ['vault', 'forge'], contributes: { commands: [{ id: 'go', title: 'Go', description: 'x', args: [{ id: 'what', label: 'what', type: 'text' }] }] } }));
  await fs.writeFile(path.join(dir, 'index.cjs'), "module.exports = { async go({ what }, corral) { const [area, name, ...args] = JSON.parse(what); await corral.out('=' + JSON.stringify(await corral[area][name](...args) ?? null)); } };");
  // the library is this folder: nothing to fetch
  process.env.CORRAL_PLUGINS_DIR = path.join(b.st, 'plugins'); await b.refresh(); await b.say('plugin enable tpl');
  const call = async (...what) => { const said = await b.say(`plugin run tpl go --what '${JSON.stringify(what)}'`), m = /=(.*)$/m.exec(said); if (!m) throw Error(said); return JSON.parse(m[1]); };
  assert.deepEqual(await call('forge', 'check', 'api'), { governed: false });
  await fs.writeFile(file, JSON.stringify({ shared: {}, repos: { api: { DEPLOY_TOKEN: S('environment'), INSTALL_TOKEN: S('repository', { dependabot: true }), DB: S('both', { from: 'staging' }) } } }));
  for (const k of ['repository:DEPLOY_TOKEN', 'repository:OLD_KEY', 'staging:INSTALL_TOKEN']) b.held.add(k); b.vars.set('repository:NODE_VERSION', '22'); b.vars.set('repository:STRAY', '1');
  const seen = await call('forge', 'check', 'api'); assert.equal(seen.governed, true); assert.ok(!JSON.stringify(seen).includes('db-p'), 'no value reaches the plugin');
  b.asked.length = 0; const done = await call('forge', 'apply', 'api');
  assert.equal(b.asked.length, 1, 'asked once'); assert.match(b.asked[0][1], /OLD_KEY · .*lost|OLD_KEY · .*perdue/); assert.equal(done.failed.length, 0, JSON.stringify(done.failed));
  const good = ['dependabot:INSTALL_TOKEN', 'production:DB', 'production:DEPLOY_TOKEN', 'repository:DB', 'repository:INSTALL_TOKEN', 'staging:DB', 'staging:DEPLOY_TOKEN'];
  assert.deepEqual([...b.held].sort(), good); assert.deepEqual([...b.vars.keys()], ['repository:NODE_VERSION'], 'the exception stays');
  // the same places for Publish; an exception is written in the file; the place of a key too
  await call('vault', 'keep', ['MY_FLAG'], { why: 'mine' }); await call('vault', 'place', 'api', 'DB', 'environment', ''); const now = JSON.parse(await fs.readFile(file, 'utf8')); assert.equal(now.keep.MY_FLAG, 'mine'); assert.ok(now.keep.CORRAL_RUNS_ON); assert.equal(now.repos.api.DB.place, 'environment'); assert.equal(now.repos.api.DB.from, undefined);
  assert.deepEqual((await call('vault', 'targets', 'api', 'prod')).entries.map(e => e.key + '@' + (e.environment || e.level)).sort(), ['DB@production', 'DEPLOY_TOKEN@production', 'INSTALL_TOKEN@repository']);
  // rebuilt: nothing without the name of the repository; then all of it goes and comes back
  const box = vscode.window.showInputBox; t.after(() => { vscode.window.showInputBox = box; }); vscode.window.showInputBox = async () => 'wrong'; b.calls.length = 0;
  assert.equal((await call('forge', 'apply', 'api', { reset: true })).refused, true); assert.ok(!b.calls.some(c => /^(DELETE|PUT)/.test(c)));
  vscode.window.showInputBox = async () => 'api'; const again = await call('forge', 'apply', 'api', { reset: true }); assert.deepEqual(again.failed, []);
  assert.deepEqual([...b.held].sort(), good.filter(x => x !== 'repository:DB')); assert.ok(b.vars.has('repository:NODE_VERSION')); const order = b.calls.filter(c => /secrets\/DEPLOY_TOKEN/.test(c)).map(c => c.split(' ')[0]); assert.deepEqual(order, ['DELETE', 'DELETE', 'PUT', 'PUT']);
});
