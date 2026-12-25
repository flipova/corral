// The work and the version of this public repository, brought back into the repository Corral is developed in (its folder
// corral/), at the end of a release: the two never drift apart, and nobody has to press "Align both versions".
//   CORRAL_SOURCE_REPO    owner/name of that repository (repository variable); empty: nothing is done, said in the log
//   CORRAL_SOURCE_TOKEN   a token that may write its contents and open its pull requests (secret)
//   CORRAL_SOURCE_PREFIX  the folder of the extension there (corral)
//   CORRAL_SOURCE_MODE    push (default): a commit on its default branch when nothing is in conflict, a pull request when
//                         that branch refuses it; pr: always a pull request
// The comparison is the one of the extension (core/public.cjs): what the source changed on its side is kept, two changes of
// one file are merged, and a real conflict is left out and named in the pull request.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { compare, applySide } = require('../core/public.cjs');
const env = process.env;
const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const say = (s, level = '') => console.log(env.GITHUB_ACTIONS && level ? `::${level} title=source::${s}` : s);

export async function align({ url, prefix = 'corral', mode = 'push', from = here, openPull = async () => '', auth = {} }) {
  // the token travels in the environment of git, never in its arguments
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: { ...env, ...auth }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim();
  // the comparison reads the history of both sides
  if (git(from, 'rev-parse', '--is-shallow-repository') === 'true') git(from, 'fetch', '-q', '--unshallow', 'origin');
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-source-'));
  try {
    const dir = path.join(tmp, 'source');
    git(tmp, 'clone', '-q', url, dir);
    const branch = git(dir, 'symbolic-ref', '--short', 'HEAD');
    const c = await compare({ dir, prefix }, { dir: from });
    const waiting = c.toPublic.size ? `${c.toPublic.size} file(s) of the source are not public yet` : '';
    if (!c.toSource.size) return { state: c.conflicts.length ? 'conflict' : 'level', version: c.version, conflicts: c.conflicts, waiting };
    await applySide(dir, prefix, c.toSource);
    git(dir, 'add', '-A', '--', prefix || '.');
    const id = ['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com'];
    const title = `chore(corral): align with the public version ${c.publicVersion}`;
    const body = [`${c.toSource.size} file(s) of the public repository at ${c.publicCommit}.`, c.merged.length ? `Changed on both sides and merged: ${c.merged.join(', ')}.` : '', ...c.conflicts.map((x) => `Conflict, left as it was: ${x.file} (${x.why}).`)].filter(Boolean).join('\n');
    git(dir, ...id, 'commit', '-qm', title, '-m', body);
    const push = (ref) => git(dir, 'push', '-q', ...(ref === branch ? [] : ['-f']), 'origin', `HEAD:refs/heads/${ref}`);
    let why = mode === 'pr' ? 'asked for' : c.conflicts.length ? 'conflicts to settle' : '';
    if (!why) { try { push(branch); return { state: 'pushed', branch, version: c.version, files: c.toSource.size, conflicts: [], waiting }; } catch (e) { why = String(e.stderr || e.message).split('\n').find((l) => /rejected|protected|denied|error/i.test(l)) || 'the branch refused the commit'; } }
    const head = `corral/public-${c.publicVersion}`;
    push(head);
    return { state: 'pull', why, pull: await openPull({ base: branch, head, title, body }), version: c.version, files: c.toSource.size, conflicts: c.conflicts, waiting };
  } finally { await fs.rm(tmp, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repo = env.CORRAL_SOURCE_REPO || '', token = env.CORRAL_SOURCE_TOKEN || '';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) { say(`nothing aligned: set the variable CORRAL_SOURCE_REPO and the secret CORRAL_SOURCE_TOKEN${repo && !token ? ' (the token is missing)' : ''}`, 'notice'); process.exit(0); }
  const auth = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: 'AUTHORIZATION: basic ' + Buffer.from('x-access-token:' + token).toString('base64') };
  const api = (method, url, body) => fetch('https://api.github.com/repos/' + repo + url, { method, headers: { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json' }, body: body && JSON.stringify(body) }).then((r) => r.json());
  const openPull = async ({ base, head, title, body }) => { const r = await api('POST', '/pulls', { base, head, title, body }); if (r.html_url) return r.html_url; const open = await api('GET', '/pulls?state=open&head=' + encodeURIComponent(repo.split('/')[0] + ':' + head)); return open[0]?.html_url || ''; };
  try {
    const r = await align({ url: 'https://github.com/' + repo + '.git', prefix: env.CORRAL_SOURCE_PREFIX ?? 'corral', mode: env.CORRAL_SOURCE_MODE || 'push', auth, openPull });
    say({ level: `level at ${r.version}`, pushed: `${r.files} file(s) aligned at ${r.version} on ${r.branch}`, pull: `${r.files} file(s) aligned at ${r.version}, to merge (${r.why}): ${r.pull}`, conflict: `conflicts to settle: ${r.conflicts.map((x) => x.file).join(', ')}` }[r.state], r.state === 'pushed' || r.state === 'level' ? 'notice' : 'warning');
    if (r.waiting) say(r.waiting, 'notice');
  } catch (e) {
    // the version is out: a source that cannot be reached is said, it does not fail the release
    say('not aligned: ' + String(e.stderr || e.message).split('\n')[0].replaceAll(token, '***'), 'warning');
  }
}
