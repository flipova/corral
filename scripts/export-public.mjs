// The public source tree of Corral, from the last commit, into a new folder (the release workflow uses it).
// The rules live in core/public.cjs, shared with the extension's "public version" action.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { exportTree, writeNew } = require('../core/public.cjs');
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: scriptDir, encoding: 'utf8' }).trim();
const destination = process.argv[2];
if (!destination || process.argv.length !== 3) throw Error('Usage: node scripts/export-public.mjs <new-directory>');
const prefix = path.relative(root, path.resolve(scriptDir, '..')).split(path.sep).filter(Boolean).join('/');
const { files } = await exportTree(root, prefix);
await writeNew(path.resolve(destination), files);
