/**
 * The manifests of the checked-out project brought to one version, in the runner (`new version` job of the pipeline):
 * the same edits as version-sync.mjs, whatever the kind (node and its workspaces and lock, rust, python, a VERSION
 * file). Bundled into the pipeline by scripts/build-version-sync.mjs; reads VERSION from the environment.
 */
import { readFileSync, readdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { planVersionSync } from '../version-sync.mjs';
import { detectKind } from '../release-kinds.mjs';

const version = process.env.VERSION || '';
const root = process.cwd();
const read = (name) => { try { return readFileSync(join(root, name), 'utf8'); } catch { return null; } };
const list = (dir) => { try { return readdirSync(join(root, dir || '.'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };
const { kind } = detectKind(readdirSync(root), read('corral.release.json'));
const plan = await planVersionSync(kind, version, read, list);
for (const c of plan.changes) { writeFileSync(join(root, c.path), c.content); console.log(`${c.path}: ${c.from} -> ${c.to}`); }
for (const s of plan.skipped) console.log(`${s.path}: left as it is (${s.reason})`);
if (!plan.changes.length) console.log(`${kind}: every manifest already says ${version} (or the tag is the version)`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${plan.changes.length}\n`);
