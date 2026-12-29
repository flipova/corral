'use strict';
/**
 * Conformity of a repository with the Corral base (the getting-started checklist of the CLI): what is present, what
 * is missing, and for what is missing a proposed fix. Checks read the working copy only; fixes are file contents the
 * caller shows in a preview before writing. Nothing here talks to the forge (forge-side settings are separate,
 * explicit actions with their own confirmation), but the files follow its conventions: `git.forge()` names it
 * (github, gitlab, gitea, forgejo).
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const { exists, readText } = require('./starter.cjs');

const WORKFLOWS = ['.github/workflows', '.gitea/workflows', '.forgejo/workflows'];
const ENV_RULES = ['.env', '.env.*', '!.env.example'];
const RENOVATE = ['renovate.json', 'renovate.json5', '.renovaterc', '.renovaterc.json', '.github/renovate.json', '.gitlab/renovate.json', '.gitea/renovate.json', '.forgejo/renovate.json'];
const CODEOWNERS = ['CODEOWNERS', 'docs/CODEOWNERS', '.github/CODEOWNERS', '.gitlab/CODEOWNERS', '.gitea/CODEOWNERS', '.forgejo/CODEOWNERS'];
/** Where each forge reads the files Corral writes. Gitea and Forgejo also run .github/workflows. */
const LAYOUT = {
  github: { pipelines: ['.github/workflows/release.yml'], codeowners: '.github/CODEOWNERS', deps: 'dependabot' },
  gitlab: { pipelines: ['.gitlab-ci.yml'], codeowners: '.gitlab/CODEOWNERS', deps: 'renovate' },
  gitea: { pipelines: ['.gitea/workflows/release.yml'], codeowners: '.gitea/CODEOWNERS', deps: 'renovate' },
  forgejo: { pipelines: ['.forgejo/workflows/release.yml', '.gitea/workflows/release.yml'], codeowners: '.gitea/CODEOWNERS', deps: 'renovate' },
};
const layout = kind => LAYOUT[kind] || LAYOUT.github;
const anyOf = async (dir, files) => { for (const f of files) if (await exists(path.join(dir, ...f.split('/')))) return f; return ''; };
const GUARD_MARK = '# corral-guard';

/** The checklist, in the order of the guide. `fix` names the proposal `propose` can make. */
const CHECKS = [
  { id: 'cloned', title: { en: 'Cloned in the workspace', fr: 'Cloné dans l’espace de travail' }, fix: 'clone' },
  { id: 'origin', title: { en: 'Remote origin set', fr: 'Dépôt distant origin défini' } },
  { id: 'readme', title: { en: 'README', fr: 'README' }, fix: 'file' },
  { id: 'license', title: { en: 'LICENSE', fr: 'LICENSE' }, fix: 'file' },
  { id: 'gitignore', title: { en: '.env files ignored by git', fr: 'Fichiers .env ignorés par git' }, fix: 'file' },
  { id: 'env-tracked', title: { en: 'No env file tracked', fr: 'Aucun fichier .env suivi par git' }, fix: 'untrack' },
  { id: 'environment', title: { en: 'ENVIRONMENT.md (the vault convention)', fr: 'ENVIRONMENT.md (convention du coffre)' }, fix: 'file' },
  { id: 'dependabot', title: { en: 'Dependency updates (Dependabot or Renovate)', fr: 'Mises à jour des dépendances (Dependabot ou Renovate)' }, fix: 'file' },
  { id: 'codeowners', title: { en: 'CODEOWNERS', fr: 'CODEOWNERS' }, fix: 'file' },
  { id: 'contract', title: { en: 'CI contract (ci/ci.yml)', fr: 'Contrat CI (ci/ci.yml)' }, fix: 'ci' },
  { id: 'pipeline', title: { en: 'Pipeline generated from the contract', fr: 'Pipeline généré depuis le contrat' }, fix: 'ci' },
  { id: 'legacy-ci', title: { en: 'One workflow: the one generated from ci/ci.yml', fr: 'Un seul workflow : celui généré depuis ci/ci.yml' }, fix: 'remove' },
  { id: 'guard', title: { en: 'Guard hook (no commit on the default branch)', fr: 'Garde-fou (pas de commit sur la branche par défaut)' }, fix: 'file' },
  { id: 'clean', title: { en: 'Clone in step with origin', fr: 'Clone à jour avec origin' } },
];

async function trackedEnvFiles(files) {
  return files.filter(f => /(^|\/)\.env(\.[^/]*)?$/.test(f) && !/\.env\.example$/.test(f));
}

/**
 * Runs the checklist on one repository folder. `git` gives { origin(), tracked(), status() } (async, may throw).
 * Returns rows { id, ok, detail }.
 */
async function check(dir, git) {
  const rows = [];
  const add = (id, ok, detail = '') => rows.push({ id, ok, detail });
  const cloned = await exists(path.join(dir, '.git'));
  const kind = (await git.forge?.().catch(() => '')) || 'github';
  const L = layout(kind);
  add('cloned', cloned);
  if (!cloned) return CHECKS.map(c => rows.find(r => r.id === c.id) || { id: c.id, ok: null, detail: 'not cloned' });
  const origin = await git.origin().catch(() => '');
  add('origin', !!origin, origin);
  add('readme', await exists(path.join(dir, 'README.md')) || await exists(path.join(dir, 'README')));
  add('license', await exists(path.join(dir, 'LICENSE')) || await exists(path.join(dir, 'LICENSE.md')) || await exists(path.join(dir, 'LICENSE.txt')));
  const ignore = (await readText(path.join(dir, '.gitignore'))) || '';
  const lines = ignore.split(/\r?\n/).map(l => l.trim());
  const missing = missingRules(lines);
  add('gitignore', missing.length === 0, missing.join(' '));
  const tracked = await trackedEnvFiles(await git.tracked().catch(() => []));
  add('env-tracked', tracked.length === 0, tracked.join(', '));
  add('environment', await exists(path.join(dir, 'ENVIRONMENT.md')));
  const deps = await anyOf(dir, [...(kind === 'github' ? ['.github/dependabot.yml', '.github/dependabot.yaml'] : []), ...RENOVATE]);
  add('dependabot', !!deps, deps || (L.deps === 'dependabot' ? '.github/dependabot.yml or renovate.json' : 'renovate.json (' + kind + ' has no Dependabot)'));
  const owners = await anyOf(dir, CODEOWNERS);
  add('codeowners', !!owners, owners || L.codeowners);
  add('contract', await exists(path.join(dir, 'ci', 'ci.yml')));
  let pipeline = '';
  for (const f of L.pipelines) if (/^# corral-pipeline/m.test((await readText(path.join(dir, ...f.split('/')))) || '')) { pipeline = f; break; }
  // a GitHub-style pipeline runs the version-sync written beside it: missing or older than this Corral, regenerate
  let syncDetail = '';
  if (pipeline && /version-sync\.bundle/.test((await readText(path.join(dir, ...pipeline.split('/')))) || '')) {
    const vs = await readText(path.join(dir, 'ci', 'lib', 'version-sync', 'version-sync.bundle'));
    const want = await readText(path.join(__dirname, '..', 'data', 'pipeline', 'version-sync.js'));
    if (vs === null) syncDetail = 'ci/lib/version-sync/version-sync.bundle missing';
    else if (want !== null && vs.replace(/\r\n/g, '\n') !== want) syncDetail = 'ci/lib/version-sync/version-sync.bundle older than this Corral';
  }
  add('pipeline', !!pipeline && !syncDetail, syncDetail || pipeline || L.pipelines[0]);
  const legacy = await legacyWorkflows(dir);
  const gone = await missingCompanions(dir);
  add('legacy-ci', legacy.length === 0 && gone.length === 0, [...legacy, ...gone.map(n => n + ' (in ci/ci.yml, missing: restore it from git)')].join(', '));
  const hook = (await readText(path.join(dir, '.git', 'hooks', 'pre-commit'))) || '';
  add('guard', hook.includes(GUARD_MARK));
  const s = await git.status().catch(() => null);
  add('clean', !!s && !s.files.length && !s.ahead && !s.behind, s ? (s.files.length + ' changed, ' + s.ahead + ' ahead, ' + s.behind + ' behind') : '');
  return rows;
}

/**
 * The workflows besides the pipeline generated from ci/ci.yml (no `# corral-pipeline` header) that the contract does not
 * name: the former Corral's (`# corral:block` sections), an older release workflow, a forgotten one. It runs beside the
 * pipeline on the same events and its failures look like the pipeline's. What no step can do (a schedule, a build on
 * demand) keeps its own file, named with its reason in `companions` of ci/ci.yml.
 */
async function legacyWorkflows(dir, declared) {
  const out = [], names = declared || Object.keys(await companions(dir));
  for (const where of WORKFLOWS) {
    for (const n of await fs.readdir(path.join(dir, where)).catch(() => [])) {
      if (!/\.ya?ml$/.test(n) || names.includes(n)) continue;
      const text = (await readText(path.join(dir, where, n))) || '';
      if (!/^# corral-pipeline/m.test(text)) out.push(where + '/' + n);
    }
  }
  return out;
}
/** The workflows the contract keeps beside the pipeline: { file: why }; none when it cannot be read. */
async function companions(dir) {
  const text = await readText(path.join(dir, 'ci', 'ci.yml'));
  if (!text || !/^companions:/m.test(text)) return {};
  const { parseContract } = await import('../services/ci-contract.mjs');
  try { return parseContract(text, { loose: true }).companions || {}; } catch { return {}; }
}
/** The ones it names and that are not there: deleted by mistake, they are in the history of git. */
async function missingCompanions(dir) {
  const out = [];
  for (const n of Object.keys(await companions(dir))) if (!await anyOf(dir, WORKFLOWS.map(w => w + '/' + n))) out.push(n);
  return out;
}

const score = rows => {
  const counted = rows.filter(r => r.ok !== null);
  return { ok: counted.filter(r => r.ok).length, total: counted.length };
};

/** Package ecosystems Dependabot can follow, from the files at the root. */
async function ecosystems(dir) {
  const found = [];
  const has = f => exists(path.join(dir, f));
  if (await has('package.json')) found.push('npm');
  if (await has('requirements.txt') || await has('pyproject.toml')) found.push('pip');
  if (await has('Cargo.toml')) found.push('cargo');
  if (await has('go.mod')) found.push('gomod');
  if (await has('composer.json')) found.push('composer');
  if (await has('Gemfile')) found.push('bundler');
  if (await has('Dockerfile')) found.push('docker');
  return found;
}

/** The rules to add to a .gitignore: git takes the last one that matches, so the exception comes after `.env.*`. */
function missingRules(lines) {
  const add = ENV_RULES.filter(r => !lines.includes(r)), keep = '!.env.example';
  if (!add.includes(keep) && (add.includes('.env.*') || lines.lastIndexOf(keep) < lines.lastIndexOf('.env.*'))) add.push(keep);
  return add;
}
/** The licence the project declares (package.json), before the one of corral.env for the repositories that say nothing. */
async function licenseOf(dir, fallback) {
  const said = JSON.parse((await readText(path.join(dir, 'package.json'))) || 'null')?.license;
  return typeof said === 'string' && !/^(UNLICENSED|SEE LICENSE)/i.test(said) ? said : fallback;
}
const PLACEHOLDER = /^(your company name|votre (société|entreprise)|company|)$/i;

/** The proposed content for a missing file. `ctx`: { repo, env (corral.env values), vaultDoc (ENVIRONMENT.md text) }. */
async function propose(dir, id, ctx) {
  const year = new Date().getFullYear();
  const holder = ctx.env.CORRAL_LICENSE_HOLDER || (PLACEHOLDER.test(String(ctx.holder || '').trim()) ? '' : ctx.holder) || ctx.env.CORRAL_ORG || ctx.repo;
  switch (id) {
    case 'readme':
      return { file: 'README.md', text: '# ' + ctx.repo + '\n\n' + (ctx.description || 'Describe what this repository does.') + '\n\n## Getting started\n\n```sh\ncorral vault run --env dev --repo ' + ctx.repo + ' -- npm start\n```\n\nThe environment of this repository is described in [ENVIRONMENT.md](ENVIRONMENT.md).\n' };
    case 'license': {
      const kind = (await licenseOf(dir, ctx.env.CORRAL_LICENSE || 'proprietary').catch(() => 'proprietary')).trim();
      // another licence is a text of its own: the project writes it
      if (!/^(MIT|proprietary)$/i.test(kind)) return null;
      if (/^MIT$/i.test(kind))
        return { file: 'LICENSE', text: 'MIT License\n\nCopyright (c) ' + year + ' ' + holder + '\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.\n' };
      return { file: 'LICENSE', text: 'Copyright (c) ' + year + ' ' + holder + '. All rights reserved.\n\nThis software and its documentation are proprietary. No part of it may be copied,\nmodified, distributed or used without the prior written permission of the holder.\n' };
    }
    case 'gitignore': {
      const current = (await readText(path.join(dir, '.gitignore'))) || '';
      const lines = current.split(/\r?\n/).map(l => l.trim());
      const add = missingRules(lines);
      return { file: '.gitignore', text: current.replace(/\s*$/, '') + (current.trim() ? '\n\n' : '') + '# environment files: the values live in the Corral vault\n' + add.join('\n') + '\n', append: true };
    }
    case 'environment':
      return { file: 'ENVIRONMENT.md', text: ctx.vaultDoc || '# Environment\n\nThe values live in the encrypted Corral vault (`corral.vault`), never in this repository.\nOpen the vault in Corral to list the keys of `' + ctx.repo + '`, then generate this file again.\n' };
    case 'dependabot': {
      if (layout(ctx.forge).deps === 'renovate') {
        return {
          file: 'renovate.json',
          text: JSON.stringify({ $schema: 'https://docs.renovatebot.com/renovate-schema.json', extends: ['config:recommended'], ignorePaths: ['.github/workflows/**', '.gitea/workflows/**', '.forgejo/workflows/**', '.gitlab-ci.yml'], prConcurrentLimit: 5, schedule: ['before 6am on monday'] }, null, 2) + '\n',
          note: 'Renovate reads this file once a Renovate bot runs for the repository (the Mend app on GitHub and gitlab.com, or a self-hosted Renovate for GitLab, Gitea and Forgejo).',
        };
      }
      const list = await ecosystems(dir);
      const pkg = JSON.parse((await readText(path.join(dir, 'package.json'))) || '{}');
      const scope = ctx.env.CORRAL_PACKAGES_SCOPE || (ctx.env.CORRAL_ORG ? '@' + ctx.env.CORRAL_ORG : '');
      const { render, needsOf } = require('./dependabot.cjs');
      return { file: '.github/dependabot.yml', text: render({ targets: (list.length ? list : ['npm']).map(e => ({ ecosystem: e, directory: '/' })), ...needsOf(pkg, scope) }) };
    }
    case 'codeowners': {
      const owner = ctx.env.CORRAL_OWNER || (ctx.env.CORRAL_ORG ? '@' + ctx.env.CORRAL_ORG : '');
      const file = layout(ctx.forge).codeowners;
      if (!owner) return { file, text: '# Set CORRAL_OWNER in corral.env (an @user, @org/team or GitLab @group), then generate this file again.\n', needs: 'CORRAL_OWNER' };
      return { file, text: '# Reviews requested from the owners of this repository.\n* ' + owner + '\n' };
    }
    case 'guard':
      return {
        file: '.git/hooks/pre-commit', mode: 0o755,
        text: '#!/bin/sh\n' + GUARD_MARK + ': no commit on the default branch (work on a branch, then open a pull request)\nbranch=$(git symbolic-ref --short HEAD 2>/dev/null)\ndefault=$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed \'s@^origin/@@\')\n[ -z "$default" ] && default=main\nif [ "$branch" = "$default" ] && [ -z "$CORRAL_ALLOW_DEFAULT" ]; then\n  echo "corral: commits go on a work branch, not on $default (CORRAL_ALLOW_DEFAULT=1 to force)" >&2\n  exit 1\nfi\n# environment files: their values live in the Corral vault\nfor f in $(git diff --cached --name-only --diff-filter=ACMR); do\n  case "$f" in\n    *.env.example) ;;\n    .env|.env.*|*/.env|*/.env.*) echo "corral: $f holds environment values, keep them in the vault (corral vault import)" >&2; exit 1 ;;\n  esac\ndone\n# private keys\nif git diff --cached -U0 --diff-filter=ACMR | grep -qE \'^\\+.*-----BEGIN ([A-Z]+ )?PRIVATE KEY-----\'; then\n  echo "corral: a private key is staged, remove it from the commit" >&2\n  exit 1\nfi\n',
      };
    default:
      return null;
  }
}

module.exports = { CHECKS, ENV_RULES, GUARD_MARK, LAYOUT, RENOVATE, CODEOWNERS, check, score, propose, ecosystems, trackedEnvFiles, legacyWorkflows, companions };
