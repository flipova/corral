'use strict';
/**
 * The pull requests of the update bots (Dependabot, Renovate) kept in check, so they do not pile up:
 *  - an older pull request for the same dependency as a newer one is closed (superseded);
 *  - a pull request whose checks fail for more than `days` is closed with a comment: nothing is deleted for good,
 *    the bot opens the next version as a new pull request (and `@dependabot reopen` brings this one back);
 *    a failing one that is still recent is left alone, and nothing is ever re-run;
 *  - a bot branch with no open pull request (merged or closed) is deleted.
 * `plan` decides from plain data; `tidy` reads the forge and applies it.
 */

const PREFIXES = ['dependabot/', 'renovate/'];
const isBotBranch = name => PREFIXES.some(p => String(name).startsWith(p));

/** The dependency a bot branch updates: dependabot/npm_and_yarn/types/node-26.6.12 -> npm_and_yarn/types/node. */
function dependencyOf(branch) {
  const rest = String(branch).replace(/^(dependabot|renovate)\//, '');
  return rest.replace(/[-_]v?\d+(\.[\w-]+)*$/, '') || rest;
}

/** The state of a commit from its check runs: failure, pending, success or none. */
function checkState(runs) {
  const list = (runs || []).filter(r => r.name !== 'Dependabot');
  if (!list.length) return 'none';
  if (list.some(r => ['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure'].includes(r.conclusion))) return 'failure';
  if (list.some(r => r.status && r.status !== 'completed')) return 'pending';
  return 'success';
}

/**
 * reviews: [{ number, branch, created, updated, state }] open bot pull requests (state from checkState);
 * branches: names of the remote branches. Returns { close: [{number, branch, reason}], remove: [branch], keep: [{number, branch, reason}] }.
 */
function plan({ reviews = [], branches = [], now = Date.now(), days = 7 } = {}) {
  const out = { close: [], remove: [], keep: [] };
  const bots = reviews.filter(r => isBotBranch(r.branch));
  const byDep = new Map();
  for (const r of bots) { const k = dependencyOf(r.branch); byDep.set(k, [...(byDep.get(k) || []), r]); }
  const closing = new Set();
  for (const group of byDep.values()) {
    group.sort((a, b) => Date.parse(b.created) - Date.parse(a.created));
    for (const old of group.slice(1)) { closing.add(old.number); out.close.push({ number: old.number, branch: old.branch, reason: 'superseded' }); }
  }
  const limit = days * 86400000;
  for (const r of bots) {
    if (closing.has(r.number)) continue;
    const since = now - Date.parse(r.updated || r.created);
    if (r.state === 'failure' && since > limit) out.close.push({ number: r.number, branch: r.branch, reason: 'failing' });
    else out.keep.push({ number: r.number, branch: r.branch, reason: r.state === 'failure' ? 'failing-recent' : r.state });
  }
  const open = new Set(bots.filter(r => !out.close.some(c => c.number === r.number)).map(r => r.branch));
  for (const b of branches) if (isBotBranch(b) && !open.has(b)) out.remove.push(b);
  return out;
}

const COMMENT = {
  superseded: 'Closed by Corral: a newer pull request updates the same dependency.',
  failing: 'Closed by Corral: the checks fail and nobody picked it up. Nothing is lost: the next version comes as a new pull request, and `@dependabot reopen` brings this one back.',
};

/** Reads the open bot pull requests of a repository, plans, and applies when `apply` is true. */
async function tidy(remote, { days = 7, apply = false, now = Date.now() } = {}) {
  const open = await remote.botReviews();
  const reviews = [];
  for (const r of open) reviews.push({ ...r, state: checkState(await remote.checkRuns(r.sha).catch(() => [])) });
  const branches = await remote.branchNames().catch(() => []);
  const p = plan({ reviews, branches, now, days });
  const done = { closed: [], removed: [], failed: [] };
  if (!apply) return { plan: p, done };
  for (const c of p.close) {
    try { await remote.closeReview(c.number, COMMENT[c.reason]); done.closed.push(c); } catch (e) { done.failed.push({ what: '#' + c.number, error: e.message }); continue; }
    if (!p.remove.includes(c.branch)) p.remove.push(c.branch);
  }
  for (const b of p.remove) {
    try { await remote.deleteBranch(b); done.removed.push(b); } catch (e) { done.failed.push({ what: b, error: e.message }); }
  }
  return { plan: p, done };
}

module.exports = { PREFIXES, isBotBranch, dependencyOf, checkState, plan, tidy, COMMENT };
