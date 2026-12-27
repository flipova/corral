'use strict';
/**
 * Which keys the code of a repository reads, and where. Searched with `git grep` in the clone: every language, a
 * fraction of a second per repository, what git ignores (node_modules, .env) left out, uncommitted files included.
 *
 *   usage(git, dir, keys)  where the given names stand: { KEY: [{ file, line, how }] }, the strongest place first
 *   scan(git, dir)         what the code reads by itself: { keys: { KEY: [{ file, line }] }, prefixes, computed }
 *
 * how: pipeline (in a pipeline template the repository ships for others: action.yml, gitlab.yml), read (process.env.X, Deno.env.get("X"), os.getenv, ${X}…), computed (its name is built from a written start),
 * named (in the code, read some other way), config (a settings or example file), test, docs. The pipelines (.github, ci/…) are left out: core/vaultplan.cjs reads those.
 * A name built while the program runs cannot be found: `prefixes` holds the ones whose start is written
 * (`VITE_${name}`), `computed` the places where nothing of the name is (env[name]).
 * `git(args, input)` runs git in the clone and gives its output; exit code 1 (nothing found) is an empty output.
 */
const NAME = '[A-Z][A-Z0-9_]*'; // ending with _: the written start of a computed name
const OUT = ['.github', '.gitea', '.forgejo', '.gitlab-ci.yml', 'ci', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'Cargo.lock', 'uv.lock', 'poetry.lock', 'composer.lock', 'corral.vault-template.json', 'corral.vault-rotation.json'];
const PATHS = ['--', '.', ...OUT.map(p => ':(exclude)' + p), ...['**/node_modules/**', '**/dist/**', '**/build/**', '**/.next/**', '**/*.min.js', '**/*.map', '**/*.bundle', '**/*.svg'].map(p => ':(exclude,glob)' + p)];
const BASE = ['grep', '--untracked', '--no-color', '-I', '-n', '-z', '-o'];

// the ways of reading an environment, as POSIX expressions of git grep; the name is found again in what they match
const Q = '["\'`]';
const READS = [
  `env\\??\\.${NAME}`,                                             // process.env.X, import.meta.env.X, Bun.env.X, env.X (Workers)
  `(env|ENV|environ|_ENV|_SERVER)(\\?\\.)?\\[ *:?${Q}${NAME}${Q}`, // process.env['X'], ENV['X'], os.environ["X"], $_ENV['X']
  `(env\\.get|env\\.has|env::var|env::var_os|env!|option_env!|LookupEnv|GetEnvironmentVariable|ENV\\.fetch|environ\\.get|fromEnvironment)\\( *${Q}?${NAME}`,
  `[A-Za-z_]*[eE][nN][vV][A-Za-z]*\\( *${Q}?${NAME}`,                 // getenv("X"), os.Getenv, env(X), and the helpers of a project: requireEnv("X")
  `\\$\\{${NAME}(:?[-?+=][^}]*)?\\}`,                              // ${X}, ${X:-default}: shell, compose, properties
  `\\$\\(${NAME}\\)`,                                              // $(X): make, MSBuild
  `\\$env:${NAME}`,                                                // PowerShell
  `secretKeyRef:.*key: *${Q}?${NAME}`,                             // Kubernetes, on one line
  `\\{[^{}]*${NAME}[^{}]*\\} *= *(process|import\\.meta|Bun)\\.env`, // const { A, B } = process.env
];
const PREFIX = `${Q}${NAME}_(${Q} *\\+|\\$\\{)`; // 'VITE_' + name, `VITE_${name}`
const COMPUTED = '(process\\.env|import\\.meta\\.env|Deno\\.env|Bun\\.env|os\\.environ|ENV)(\\.get|\\.fetch)?[[(] *[a-z_$][A-Za-z0-9_.$]* *[])]';

/** Names every system or pipeline gives: read by the code, never a key of the vault. */
const SYSTEM = /^(CI|HOME|PATH|PWD|USER|SHELL|LANG|TERM|TZ|TMPDIR|TEMP|TMP|HOSTNAME|PORT|DEBUG|EDITOR|APPDATA|LOCALAPPDATA|USERPROFILE|COMSPEC|NODE_ENV|NODE_DEBUG|NODE_OPTIONS|NO_COLOR|FORCE_COLOR|DEV|PROD|MODE|SSR|BASE_URL|RUST_LOG|OUT_DIR|DISPLAY)$|^(GITHUB|GITEA|FORGEJO|RUNNER|GITLAB|CARGO|XDG|LC|NPM_CONFIG|VSCODE|ELECTRON|JEST|VITEST|PLAYWRIGHT|RELEASE)_/;

const RANK = { read: 0, computed: 1, named: 2, config: 3, pipeline: 4, test: 5, docs: 6 };
/** What a file is, from its path: test, docs, pipeline, config or code. */
function kindOf(file) {
  if (/(^|\/)(tests?|__tests__|__mocks__|spec|e2e|fixtures)\/|[._-](test|spec)\.[a-z]+$|(^|\/)((vitest|jest)[.\w-]*|conftest)\.\w+$/i.test(file)) return 'test';
  if (/\.(md|mdx|rst|adoc|txt)$/i.test(file) || /(^|\/)(docs?|documentation)\//i.test(file)) return 'docs';
  if (/(^|\/)(action|gitlab|[\w.-]*\.?gitlab-ci)\.ya?ml$|(^|\/)ci-lib\/|(^|\/)(pipeline(-\w+)?|workflows?(-templates)?)\/.*\.ya?ml$/i.test(file)) return 'pipeline';
  if (/(^|\/)\.env|\.(example|sample|template|dist|json|jsonc|ya?ml|toml|ini|cfg|conf|properties|tfvars)$/i.test(file)) return 'config';
  return 'code';
}
/** file NUL line NUL match, one per line; a match cut by a line break of the file never happens (git grep works by line). */
function parse(out) {
  const rows = [];
  for (const l of String(out).split('\n')) { const p = l.split('\0'); if (p.length >= 3) rows.push({ file: p[0], line: Number(p[1]), text: p.slice(2).join('\0') }); }
  return rows;
}
const namesIn = text => (text.match(new RegExp('(?<![A-Za-z0-9_])' + NAME + '(?![A-Za-z0-9_])', 'g')) || []).filter(k => k.length > 1 && !k.endsWith('_'));
/** The written starts of computed names in some matches: [{ prefix, file, line }]; short ones would match anything. */
const startsIn = rows => rows.flatMap(r => (r.text.match(/(?<![A-Za-z0-9_])[A-Z][A-Z0-9_]{2,}_(?![A-Za-z0-9_])/g) || []).map(prefix => ({ prefix, file: r.file, line: r.line })));

/** Every place the code reads, or could read, a variable. */
async function reads(git, dir) {
  return parse(await git(dir, [...BASE, '-E', ...READS.flatMap(p => ['-e', p]), ...PATHS]));
}

/** Where the code reads a name nothing of which is written (env[name]): [{ file, line }]. */
const computed = (git, dir) => git(dir, [...BASE, '-E', '-e', COMPUTED, ...PATHS]).then(o => parse(o).filter(r => !['docs', 'test', 'pipeline'].includes(kindOf(r.file))).map(r => ({ file: r.file, line: r.line })));

async function scan(git, dir) {
  const [found, starts, unknown] = await Promise.all([
    reads(git, dir),
    git(dir, [...BASE, '-E', '-e', PREFIX, ...PATHS]).then(parse),
    computed(git, dir),
  ]);
  const keys = {};
  for (const r of found) {
    const kind = kindOf(r.file);
    if (['docs', 'test', 'pipeline'].includes(kind)) continue;
    // a shell script sets most of its ${X} itself: its own names are not keys to provide
    if (/^\$[{(]/.test(r.text) && kind === 'code') continue;
    for (const k of namesIn(r.text)) if (k !== 'ENV' && !SYSTEM.test(k)) (keys[k] ||= []).push({ file: r.file, line: r.line });
  }
  const code = rows => rows.filter(r => !['docs', 'test', 'pipeline'].includes(kindOf(r.file)));
  return {
    keys,
    prefixes: startsIn(code(starts)),
    computed: unknown,
  };
}

async function usage(git, dir, keys, { max = 5 } = {}) {
  const list = [...new Set(keys)].filter(k => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k));
  const out = Object.fromEntries(list.map(k => [k, []]));
  if (!list.length) return out;
  const wanted = new Set(list);
  const [named, read, starts] = await Promise.all([git(dir, [...BASE, '-w', '-F', '-f', '-', ...PATHS], list.join('\n') + '\n').then(parse), reads(git, dir), git(dir, [...BASE, '-E', '-e', PREFIX, ...PATHS]).then(parse)]);
  const prefixes = startsIn(starts.filter(r => kindOf(r.file) === 'code'));
  const isRead = new Set(read.flatMap(r => namesIn(r.text).map(k => r.file + '\0' + r.line + '\0' + k)));
  for (const r of named) {
    if (!wanted.has(r.text)) continue;
    const kind = kindOf(r.file);
    const at = isRead.has(r.file + '\0' + r.line + '\0' + r.text);
    out[r.text].push({ file: r.file, line: r.line, how: ['docs', 'test', 'pipeline'].includes(kind) ? kind : at ? 'read' : kind === 'config' ? 'config' : 'named' });
  }
  for (const k of list) {
    const p = prefixes.find(x => k.startsWith(x.prefix) && k !== x.prefix);
    if (p) out[k].push({ file: p.file, line: p.line, how: 'computed' });
  }
  const late = r => (kindOf(r.file) === 'code' ? 0 : 1);
  for (const k of list) out[k] = out[k].sort((a, b) => RANK[a.how] - RANK[b.how] || late(a) - late(b) || a.file.localeCompare(b.file) || a.line - b.line).slice(0, max);
  return out;
}

module.exports = { usage, scan, computed, kindOf, namesIn, SYSTEM, RANK };
