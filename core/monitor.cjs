'use strict';
/**
 * The pipelines and the pull requests of the fleet, read on each forge, and what can be done about them: the Watch
 * screen. The same code runs in the extension and in the phone when the computer is off (core/mobile.cjs), so it only
 * uses the client of core/fleetforge.cjs, GitHub-shaped on every forge.
 */
const FAILED = ['failure', 'timed_out', 'startup_failure'];
const enc = encodeURIComponent;
const baseOf = r => '/repos/' + r.org.split('/').map(enc).join('/') + '/' + enc(r.repo);

function runRow(r) {
  return { id: r.id, name: r.name || 'pipeline', title: String(r.display_title || r.name || '').slice(0, 140), branch: r.head_branch || '', state: r.status !== 'completed' ? 'running' : FAILED.includes(r.conclusion) ? 'failed' : r.conclusion === 'success' ? 'passed' : 'other', url: r.html_url || '', at: r.updated_at || r.created_at || '', sha: r.head_sha || '' };
}

/** One repository: { repo, place, state, runs (what fails or runs, else the last one), prs }. Never throws. */
async function look(repo, remote, client) {
  const out = { repo, place: remote ? remote.host + '/' + remote.org + '/' + remote.repo : '', state: 'none', runs: [], prs: [], error: '' };
  if (!remote) return { ...out, state: 'error', error: 'no origin' };
  const base = baseOf(remote);
  const [runs, pulls] = await Promise.allSettled([client.call(base + '/actions/runs?per_page=40'), client.call(base + '/pulls?state=open&per_page=30')]);
  if (runs.status === 'fulfilled') {
    const all = (runs.value?.workflow_runs || []).map(runRow);
    // the state of a branch is its last run of each workflow: an old failure followed by a success is over
    const last = new Map();
    for (const r of all) { const k = r.name + ' ' + r.branch; if (!last.has(k)) last.set(k, r); }
    const now = [...last.values()];
    const bad = now.filter(r => r.state === 'failed'), on = all.filter(r => r.state === 'running');
    out.state = bad.length ? 'failed' : on.length ? 'running' : now.length ? 'passed' : 'none';
    out.runs = [...on, ...bad].slice(0, 8);
    if (!out.runs.length && now.length) out.runs = [now[0]];
  } else out.error = runs.reason.message;
  if (pulls.status === 'fulfilled') {
    out.prs = (Array.isArray(pulls.value) ? pulls.value : []).map(p => {
      // the last run of each workflow on that commit: a failure run again with success is over
      const last = new Map();
      for (const r of (runs.value?.workflow_runs || []).map(runRow)) if (r.sha && r.sha === p.head?.sha && !last.has(r.name)) last.set(r.name, r);
      const mine = [...last.values()];
      return { number: p.number, title: String(p.title || '').slice(0, 140), branch: p.head?.ref || '', into: p.base?.ref || '', sha: p.head?.sha || '', url: p.html_url || '', author: p.user?.login || '', draft: !!p.draft, checks: mine.some(r => r.state === 'failed') ? 'failed' : mine.some(r => r.state === 'running') ? 'running' : mine.length ? 'passed' : 'none' };
    });
  } else out.error ||= pulls.reason.message;
  if (out.error && !out.runs.length && !out.prs.length) out.state = 'error';
  return out;
}

/** Every repository, four at a time; `each` gets a row as soon as it is read. entries: [{ repo, remote, client() }] */
async function lookAll(entries, each = () => {}) {
  const rows = new Array(entries.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(4, entries.length) }, async () => {
    while (i < entries.length) {
      const at = i++; const e = entries[at];
      rows[at] = await Promise.resolve().then(e.client).then(c => look(e.repo, e.remote, c)).catch(err => ({ repo: e.repo, place: '', state: 'error', runs: [], prs: [], error: err.message }));
      each(rows[at]);
    }
  }));
  return rows;
}

/** What each action is for the policy (core/policy.cjs) and for the question asked before it. */
const ACTIONS = {
  rerun: { policy: 'dispatch', en: 'Run again', fr: 'Relancer' },
  cancel: { policy: 'dispatch', en: 'Cancel the run', fr: 'Annuler le run' },
  merge: { policy: 'mergeDelivery', en: 'Merge', fr: 'Fusionner' },
};
async function act(remote, client, { action, id, sha }) {
  const base = baseOf(remote);
  if (!Object.hasOwn(ACTIONS, action) || !/^\d+$/.test(String(id))) throw Error('Unknown action.');
  if (action === 'cancel') return client.call(base + '/actions/runs/' + id + '/cancel', { method: 'POST' });
  if (action === 'rerun') {
    // only what failed; a run with nothing failed (cancelled) starts again whole
    try { return await client.call(base + '/actions/runs/' + id + '/rerun-failed-jobs', { method: 'POST' }); } catch (e) { if (e.status && ![403, 404, 409, 422].includes(e.status)) throw e; }
    return client.call(base + '/actions/runs/' + id + '/rerun', { method: 'POST' });
  }
  // the commit read on the screen: a branch pushed since is refused by the forge
  if (!/^[0-9a-f]{40,64}$/i.test(String(sha))) throw Error('Refresh before merging: the commit is not known.');
  const r = await client.call(base).catch(() => null);
  const method = r?.allow_merge_commit === false ? (r.allow_squash_merge === false ? 'rebase' : 'squash') : 'merge';
  return client.call(base + '/pulls/' + id + '/merge', { method: 'PUT', body: JSON.stringify({ sha, merge_method: method }) });
}
module.exports = { look, lookAll, act, ACTIONS };
