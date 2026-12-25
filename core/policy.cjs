'use strict';

const fs = require('node:fs/promises');
const { inside } = require('./project.cjs');

const operations = {
  sync: ['git pull', 'write'],
  start: ['work start', 'write'],
  save: ['git commit', 'write'],
  publish: ['git push', 'write', true],
  hotfix: ['git push', 'admin', true], // straight to the default branch, past its review
  review: ['work pr open', 'write', true],
  mergeDelivery: ['work pr merge', 'write', true],
  deleteDelivery: ['branch delete', 'write', true],
  switchBranch: ['git checkout', 'write'],
  createIssue: ['work issue create', 'write', true],
  dispatch: ['ci run', 'write', true],
  createRelease: ['release run', 'admin', true],
  publishRelease: ['release run', 'admin', true],
  recoverRelease: ['release resume', 'admin', true],
  syncSecret: ['vault publish', 'admin', true],
  generateWorkflow: ['ci sync', 'write'],
  syncManifests: ['release version sync', 'write'],
  generateDocsSite: ['docs generate', 'write'],
  projectStarter: ['repos create', 'write'],
  runTask: ['script run', 'admin'],
  forgeAdmin: ['forge settings', 'admin', true],
  protectBranch: ['forge rulesets apply', 'admin', true],
  runnerAdmin: ['forge runner setup', 'admin', true],
  removeRunner: ['forge runner remove', 'admin', true],
  runnerRouting: ['forge runner switch', 'admin', true],
  runnerFallback: ['forge runner fallback', 'admin', true],
  runnerService: ['forge runner start', 'admin'],
  importAudit: ['tools policy audit', 'admin'],
  translateDocs: ['docs translate', 'write', true],
  auditPublish: ['tools policy audit', 'admin', true],
  configureReviews: ['forge rulesets reviews', 'admin', true],
  configureExceptions: ['forge rulesets bypass', 'admin', true],
  configureTeam: ['forge access grant', 'admin', true],
};

async function checkPolicies(roots, operation, provider) {
  if (!Object.hasOwn(operations, operation)) return;
  const [command, baseLevel, modifiesRemote] = operations[operation];
  const [model, { translatePath }] = await Promise.all([
    import('../services/policy-model.mjs'),
    import('../services/command-layout.mjs'),
  ]);
  let login;
  let permission;
  const approvals = [];
  for (const root of new Set(roots)) {
    let source;
    try {
      source = await fs.readFile(await inside(root, 'corral.policy.json'), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw Error('Could not read the Corral policy for this workspace.');
    }
    let policy;
    try { policy = JSON.parse(source); } catch { throw Error('Invalid JSON in corral.policy.json.'); }
    const issues = model.validate(policy);
    if (issues.length) throw Error('Invalid corral.policy.json: ' + issues.join(' · '));
    const canonical = translatePath(command);
    if ((policy.deny || []).some(path => translatePath(path) === canonical)) {
      throw Error('The Corral policy denies ' + canonical + '.');
    }
    const rank = level => model.LEVELS.indexOf(level);
    const minimum = Math.max(
      rank(baseLevel),
      modifiesRemote ? rank(policy.remote) : -1,
      ...Object.entries(policy.require || {}).filter(([path]) => translatePath(path) === canonical)
        .map(([, level]) => rank(level)),
    );
    login ??= await provider.identity();
    if (!login) throw Error('Authenticate with the repository forge before applying the Corral policy.');
    let role = model.roleOf(login, policy);
    if (model.githubMode(policy)) {
      permission ??= await provider.githubPermission(login);
      if (!permission || !model.GH_PERMS.includes(permission)) throw Error('Could not verify the GitHub permission required by the Corral policy.');
      const forgeRole = model.githubMap(policy)[permission];
      const explicit = model.explicitRole(login, policy);
      role = explicit && rank(explicit) < rank(forgeRole) ? explicit : forgeRole;
    }
    if (rank(role) < minimum) throw Error('The Corral policy requires the ' + model.LEVELS[minimum] + ' role for ' + canonical + '.');
    if (minimum === rank('admin') && model.approvalSettings(policy).required > 0) {
      approvals.push({
        ...model.approvalSettings(policy),
        isAdmin: async user => {
          const explicit = model.explicitRole(user, policy);
          if (!model.githubMode(policy)) return model.roleOf(user, policy) === 'admin';
          const permission = await provider.githubPermission(user);
          return model.githubMap(policy)[permission] === 'admin' && (!explicit || explicit === 'admin');
        },
      });
    }
  }
  if (approvals.length) {
    if (!provider.approve) throw Error('The Corral policy requires separate approval.');
    await provider.approve(login, approvals);
  }
}

module.exports = { checkPolicies };
