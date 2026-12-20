import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const gitAt = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
const root = gitAt(scriptDir, 'rev-parse', '--show-toplevel').trim();
const git = (...args) => gitAt(root, ...args);
const destination = process.argv[2];
if (!destination || process.argv.length !== 3) throw Error('Usage: node scripts/export-public.mjs <new-directory>');

const extension = path.relative(root, path.resolve(scriptDir, '..')).split(path.sep).filter(Boolean).join('/');
const prefix = extension && extension + '/';
const sourceFiles = new Set([
  '.vscodeignore', 'LICENSE', 'README.md', 'package.json', 'extension.cjs', 'scripts/export-public.mjs',
]);
const sourceTree = /^(core|data|media|services|test)\/(?:[\w.-]+\/)*[\w.-]+\.(?:cjs|mjs|js|json|ya?ml|css|svg)$/;
const workflow = '.github/workflows/corral-release.yml';
const files = new Map();
for (const record of git('ls-tree', '-r', '-z', 'HEAD').split('\0').filter(Boolean)) {
  const tab = record.indexOf('\t');
  const [mode, type, object] = record.slice(0, tab).split(' ');
  const name = record.slice(tab + 1);
  const local = name === workflow ? name : name.startsWith(prefix) ? name.slice(prefix.length) : '';
  if (local !== workflow && !sourceFiles.has(local) && !sourceTree.test(local)) continue;
  if (local.split('/').some(segment => segment.startsWith('.')) && ![workflow, '.vscodeignore'].includes(local)) continue;
  if (local.startsWith('data/ci-lib/strix/')) continue;
  if (type !== 'blob' || mode !== '100644') throw Error('Expected a regular source file: ' + local);
  files.set(local, object);
}
for (const file of [...sourceFiles, workflow]) {
  if (!files.has(file)) throw Error('Missing tracked release file: ' + file);
}

const output = path.resolve(destination);
await fs.mkdir(output);
try {
  for (const [file, object] of files) {
    let source = git('cat-file', 'blob', object);
    if (file === 'services/ci/steps.mjs') {
      source = source.replace(/^\s*\{ id: 'pentest',.*\r?\n/m, '\n');
    }
    const target = path.join(output, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, source, { flag: 'wx' });
  }
} catch (error) {
  await fs.rm(output, { recursive: true, force: true });
  throw error;
}
