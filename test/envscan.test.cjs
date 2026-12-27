'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const S = require('../core/envscan.cjs');

const git = async (cwd, args, input) => { const r = spawnSync('git', args, { cwd, input: input ?? '', encoding: 'utf8' }); if (r.status > 1) throw Error(r.stderr); return r.stdout; };
async function repo(t, files) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-scan-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  for (const [f, text] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(dir, f)), { recursive: true }); await fs.writeFile(path.join(dir, f), text); }
  return dir;
}

test('every way of reading an environment, language by language', async t => {
  const ways = {
    'a.ts': 'const a = process.env.K_DOT, b = process.env["K_BRACKET"], c = import.meta.env.K_VITE;\nconst { K_ONE, K_TWO: x } = process.env;\nrequireEnv("K_HELPER");\n',
    'b.ts': "Deno.env.get('K_DENO'); Bun.env.K_BUN; c.env.K_WORKER; process.env?.K_OPT\n",
    'c.py': 'os.environ["K_PY"]; os.environ.get("K_PYGET"); os.getenv("K_PYENV")\n', 'd.go': 'os.Getenv("K_GO"); os.LookupEnv("K_GOL")\n',
    'e.rs': 'std::env::var("K_RS"); env!("K_RSM")\n', 'f.rb': "ENV['K_RB']; ENV.fetch('K_RBF')\n", 'g.php': "getenv('K_PHP'); $_ENV['K_PHPA']\n",
    'H.java': 'System.getenv("K_JAVA");\n', 'I.cs': 'Environment.GetEnvironmentVariable("K_CS");\n', 'j.dart': "String.fromEnvironment('K_DART')\n", 'k.ps1': '$env:K_PS\n',
    'supabase/config.toml': 'pass = "env(K_TOML)"\n', 'compose.yaml': 'X: ${K_COMPOSE:-}\nY: ${K_COMPOSE2}\n', 'k8s.yaml': '- { name: Z, valueFrom: { secretKeyRef: { name: s, key: K_K8S } } }\n', 'schema.prisma': 'url = env("K_PRISMA")\n',
  };
  const dir = await repo(t, ways);
  const expected = [...new Set(Object.values(ways).join(' ').match(/K_[A-Z0-9_]+/g))].sort();
  assert.deepEqual(Object.keys((await S.scan(git, dir)).keys).filter(k => k.startsWith('K_')).sort(), expected);
  const u = await S.usage(git, dir, expected);
  assert.deepEqual(expected.filter(k => u[k][0]?.how !== 'read'), []);
});

test('where a key stands: code before example, test and docs; pipelines, lock files and ignored files left out; whole names only', async t => {
  const dir = await repo(t, {
    '.gitignore': '.env\nnode_modules\n', '.env': 'A_KEY=1\n', 'node_modules/x/i.js': 'process.env.A_KEY', '.github/workflows/r.yml': '${{ secrets.PIPE_KEY }}', 'ci/ci.yml': 'PIPE_KEY',
    'README.md': 'A_KEY DOC_KEY', '.env.example': 'A_KEY=\nEXAMPLE_KEY=\n', 'src/a.test.ts': 'process.env.TEST_KEY', 'src/z.ts': 'const n = 1;\nprocess.env.A_KEY; const names = ["LIST_KEY"]; process.env.A_KEY_LONG', 'src/b.ts': 'process.env[`VITE_${name}`]; process.env[name]',
  });
  const u = await S.usage(git, dir, ['A_KEY', 'DOC_KEY', 'EXAMPLE_KEY', 'TEST_KEY', 'LIST_KEY', 'PIPE_KEY', 'VITE_URL', 'NOWHERE', 'bad name']);
  assert.deepEqual(u.A_KEY[0], { file: 'src/z.ts', line: 2, how: 'read' }); assert.equal(u.A_KEY.length, 3);
  assert.deepEqual(Object.fromEntries(Object.entries(u).map(([k, v]) => [k, v[0]?.how || ''])), { A_KEY: 'read', DOC_KEY: 'docs', EXAMPLE_KEY: 'config', TEST_KEY: 'test', LIST_KEY: 'named', PIPE_KEY: '', VITE_URL: 'computed', NOWHERE: '' });
  const s = await S.scan(git, dir);
  assert.deepEqual(Object.keys(s.keys).sort(), ['A_KEY', 'A_KEY_LONG']); assert.equal(s.prefixes[0].prefix, 'VITE_'); assert.deepEqual(s.computed, [{ file: 'src/b.ts', line: 1 }]);
});

test('a pipeline template the repository ships for others is not its code', async t => {
  const dir = await repo(t, { 'data/ci-lib/pages/action.yml': 'run: x ${{ secrets.CF_TOKEN }} ${CF_ID}\n', 'data/ci-lib/pages/meta.json': '{"secrets":["CF_TOKEN"]}', 'compose.yml': 'a: ${REAL_KEY}\n' });
  const u = await S.usage(git, dir, ['CF_TOKEN', 'CF_ID', 'REAL_KEY']);
  assert.deepEqual(Object.values(u).map(x => x[0].how), ['pipeline', 'pipeline', 'read']); assert.deepEqual(Object.keys((await S.scan(git, dir)).keys), ['REAL_KEY']);
});

test('corral env scan: each key with its place; a clone git cannot search does not hide the others', async t => {
  const { vscode, context } = require('./helpers/vscode-mock.cjs');
  const { createHost } = require('../host.cjs');
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-scan-ws-'));
  t.after(() => fs.rm(ws, { recursive: true, force: true }));
  const st = path.join(ws, 'starter'); await fs.mkdir(st); await fs.writeFile(path.join(st, 'repos.txt'), 'api\nempty\n'); await fs.writeFile(path.join(st, 'corral.env'), 'CORRAL_ORG=acme\n');
  for (const n of ['api', 'empty']) { await fs.mkdir(path.join(ws, n)); execFileSync('git', ['init', '-q'], { cwd: path.join(ws, n) }); }
  await fs.writeFile(path.join(ws, 'api', 'index.ts'), '\nDeno.env.get("MAIL_KEY")\n');
  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(st) }];
  const msgs = [];
  const host = createHost(context, { engine: () => ({ status: async () => ({ files: [] }) }), ghPath: () => 'gh', gitPath: () => 'git', onSelectRepo: async () => {}, openPanel: async () => {}, record: async () => {}, authorize: async () => {} });
  const view = { postMessage: async m => { msgs.push(m); return true; } };
  await host.handle(view, { type: 'fleet:refresh' });
  const lines = [];
  await host.execute('env scan', x => lines.push(x));
  assert.ok(lines.some(l => /MAIL_KEY +index\.ts:2/.test(l)), lines.join('\n'));
  assert.ok(!lines.some(l => /^empty/.test(l)));
});
