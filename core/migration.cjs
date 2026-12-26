'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { inside, splitTag } = require('./project.cjs');
const { adoptRunnerRouting } = require('./infrastructure.cjs');

async function readFile(root, name) {
  try {
    const file = await inside(root, name);
    if (!(await fs.stat(file)).isFile()) return null;
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

/** The name of the repository: the one of its origin (a clone can live in a folder of any name), else its folder. */
async function nameOf(root) {
  const config = await fs.readFile(path.join(root, '.git', 'config'), 'utf8').catch(() => '');
  const url = /\[remote "origin"\][^[]*?\burl\s*=\s*(\S+)/.exec(config)?.[1] || '';
  return /([^/:]+?)(?:\.git)?\/?$/.exec(url)?.[1] || path.basename(root);
}
/** The web host of the origin ('' without one, or when it is a folder). */
async function hostOf(root) {
  const config = await fs.readFile(path.join(root, '.git', 'config'), 'utf8').catch(() => '');
  const url = /\[remote "origin"\][^[]*?\burl\s*=\s*(\S+)/.exec(config)?.[1] || '';
  const web = /^https?:\/\/(?:[^/@]*@)?([^/]+)/i.exec(url);
  const ssh = web ? null : /^(?:ssh:\/\/)?(?:[^/@:]+@)([^/:]+)/i.exec(url);
  return (web?.[1] || ssh?.[1] || '').toLowerCase();
}
async function workflowPlan(root, forge, { routeRunners = false, host = '' } = {}) {
  const [contracts, workflows, libs, ecosystem] = await Promise.all([
    import('../services/ci-contract.mjs'),
    import('../services/pipeline-model.mjs'),
    import('../services/ci-lib.mjs'),
    import('../services/release-kinds.mjs'),
  ]);
  if (!Object.hasOwn(workflows.PIPELINES, forge)) throw Error('Unsupported workflow format.');
  const contractText = await readFile(root, 'ci/ci.yml');
  if (contractText === null) throw Error('Create a ci/ci.yml contract before generating the workflow.');
  const contract = contracts.parseContract(contractText);
  const { kind } = ecosystem.detectKind(await fs.readdir(root), contract.kind);
  const pipeline = workflows.PIPELINES[forge];
  // where the repository lives: a GitHub Enterprise Server and Gitea / Forgejo have their own registry
  const where = { host: host || await hostOf(root) };
  const current = await readFile(root, pipeline.file);
  const render = (kind, contract) => {
    const raw = pipeline.render(kind, contract, where);
    if (!routeRunners || forge !== 'github') return raw;
    const newline = raw.indexOf('\n');
    const body = adoptRunnerRouting(raw.slice(newline + 1));
    return raw.slice(0, newline).replace(/sha256:[a-f0-9]+$/, 'sha256:' + workflows.fingerprint(body)) + '\n' + body;
  };
  const files = [{
    path: pipeline.file,
    current,
    content: render(kind, contract),
    state: workflows.inspectPipeline(current, kind, render, contract).state,
  }];
  for (const id of libs.libsUsed(contract)) {
    const name = libs.libPath(id, forge);
    const current = await readFile(root, name);
    // a sub-workflow of the project itself: used as it is, never written
    if (!libs.hasLib(id)) {
      if (current === null) throw Error('ci/ci.yml uses ci/lib/' + id + ': neither in the registry of Corral nor in the repository (' + name + ').');
      files.push({ path: name, current, content: current, state: 'unmanaged' });
      continue;
    }
    files.push({
      path: name,
      current,
      content: libs.renderLib(id, forge, where),
      state: libs.inspectLib(current, id, forge, where).state,
    });
  }
  // the script the `new version` job runs to write the version into the manifests (every forge)
  {
    const current = await readFile(root, workflows.VERSION_SYNC_FILE);
    const content = workflows.versionSyncScript();
    files.push({ path: workflows.VERSION_SYNC_FILE, current, content, state: current === null ? 'missing' : current.replace(/\r\n/g, '\n') === content ? 'current' : 'outdated' });
  }
  // what the pipeline does, in words and as a graph: written with it, so it never says something else
  {
    const docs = await import('../services/ci-docs.mjs');
    const current = await readFile(root, docs.DOCS_FILE);
    // the inputs of the sub-workflows that are not in the registry: read in the project's own files
    const { parse } = await import('../services/yaml-lite.mjs');
    const own = {};
    for (const id of libs.libsUsed(contract).filter(id => !libs.hasLib(id))) {
      try { own[id] = Object.fromEntries(Object.entries(parse(await readFile(root, libs.libPath(id, forge)) || '').inputs || {}).map(([k, v]) => [k, v?.description || ''])); } catch { /* a file only the runner understands */ }
    }
    const content = docs.renderCiDocs(contract, { repo: await nameOf(root), kind, own, forge });
    files.push({ path: docs.DOCS_FILE, current, content, state: docs.inspectCiDocs(current, content) });
  }
  return files;
}

/**
 * The manifests of a clone brought to a version, for a review before writing: the same code as the `new version` job
 * of the pipelines (data/pipeline/version-sync.js: Corral's version-sync and the updaters of release-please), so what
 * Corral proposes here is what the pipeline commits. { changes: [{ path, from, to, content, current }], skipped }.
 */
async function manifestPlan(root, tag) {
  const parts = splitTag(tag);
  if (!parts) throw Error('Enter a SemVer version.');
  const bundle = require('../data/pipeline/version-sync.js');
  const r = await bundle.syncAll(root, parts.version, { dry: true });
  const changes = [];
  for (const c of r.changes) changes.push({ ...c, from: c.from || '·', current: await readFile(root, c.path) });
  return { kind: r.kind, declared: r.declared, changes, skipped: r.skipped || [] };
}

async function projectStarter(root) {
  const [contracts, ecosystem] = await Promise.all([
    import('../services/ci-contract.mjs'),
    import('../services/ecosystem.mjs'),
  ]);
  const names = ['README.md', 'ci/ci.yml', '.gitignore'];
  const contents = [
    '# ' + path.basename(root).replace(/[\r\n]/g, ' ') + '\n',
    contracts.writeContract(contracts.proposeContract(task => ecosystem.commandFor(root, task))),
    ['.env', '.env.*', '!.env.example', '.secrets/', 'corral.vault', 'node_modules/', 'dist/', ''].join('\n'),
  ];
  const files = [];
  for (const [index, name] of names.entries()) {
    await safeDestination(root, name);
    if (await readFile(root, name) === null) files.push({ path: name, content: contents[index], current: null });
  }
  return files;
}

function readLegacySettings(text, filePath) {
  const values = new Map();
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const assignment = /^\s*(?:export\s+)?(CORRAL_WORKSPACE|CORRAL_HOST|CORRAL_FORGE|CORRAL_ASSETS|CORRAL_DOC_LANG|CORRAL_RUNNER_HOSTED|CORRAL_RUNNER_LABELS|CORRAL_AUDIT_URL)\s*=\s*(.*?)\s*$/.exec(line);
    if (!assignment) continue;
    const value = assignment[2].replace(/^(["'])(.*)\1$/, '$2');
    if (value) values.set(assignment[1], value);
  }
  const workspace = values.get('CORRAL_WORKSPACE');
  const host = values.get('CORRAL_HOST')?.toLowerCase();
  const forge = values.get('CORRAL_FORGE')?.toLowerCase();
  const assignments = [];
  if (workspace) assignments.push({ key: 'workspaceRoot', value: path.resolve(path.dirname(filePath), workspace) });
  const assets = values.get('CORRAL_ASSETS');
  if (assets) assignments.push({ key: 'docsAssets', value: path.resolve(path.dirname(filePath), assets) });
  const language = values.get('CORRAL_DOC_LANG');
  if (language && /^[a-z]{2}(?:-[a-zA-Z]{2,4})?$/.test(language)) assignments.push({ key: 'docsLanguage', value: language });
  const hosted = values.get('CORRAL_RUNNER_HOSTED');
  if (hosted && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(hosted)) assignments.push({ key: 'hostedRunnerLabel', value: hosted });
  const labels = values.get('CORRAL_RUNNER_LABELS');
  if (labels && /^[a-zA-Z0-9_,. -]+$/.test(labels)) assignments.push({ key: 'runnerLabels', value: labels });
  const endpoint = values.get('CORRAL_AUDIT_URL');
  if (endpoint) {
    try {
      const { auditLocation } = require('./audit.cjs');
      assignments.push({ key: 'auditEndpoint', value: auditLocation(endpoint).href });
    } catch { /* skip URLs carrying credentials or unsupported schemes */ }
  }
  if (host && /^(?:[a-z0-9-]+[.])*[a-z0-9-]+(?::[0-9]+)?$/.test(host)
    && host !== 'github.com' && ['gitlab', 'gitea', 'forgejo'].includes(forge)) {
    assignments.push({ key: 'forgeTypes', host, value: forge });
  }
  return assignments;
}

async function exportDocument(root, name, audience) {
  const [core, rendering] = await Promise.all([
    import('../services/docs-core.mjs'),
    import('../services/docs-render.mjs'),
  ]);
  if (!Object.hasOwn(rendering.AUDIENCE_LEVEL, audience)) throw Error('Unsupported audience.');
  const source = await readFile(root, name);
  if (source === null) throw Error('Document no longer exists.');
  const document = core.parseDocument(source.replace(/\r\n/g, '\n'));
  const blocks = core.blocksOf(document.items);
  if (!blocks.length) throw Error('The selected file has no versioned Corral document blocks.');
  if (document.problems.length || blocks.some(block => (
    block.extra.audience && !Object.hasOwn(rendering.AUDIENCE_LEVEL, block.extra.audience)
  ))) throw Error('Fix invalid Corral document blocks or audience attributes before exporting.');
  return core.redact(rendering.renderDocMarkdown(document, { audience }), audience);
}

async function safeDestination(root, name) {
  const segments = name.split('/');
  if (segments.some(segment => !segment || segment === '.' || segment === '..' || /[\\:\0]/.test(segment))) {
    throw Error('Invalid project path.');
  }
  let dir = await fs.realpath(root);
  for (const [index, segment] of segments.entries()) {
    dir = path.join(dir, segment);
    let stat;
    try { stat = await fs.lstat(dir); } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const last = index === segments.length - 1;
    if (last ? !stat.isFile() : !stat.isDirectory()) throw Error('Unsafe project path: ' + name);
  }
  return dir;
}

module.exports = { manifestPlan, workflowPlan, safeDestination, exportDocument, readLegacySettings, projectStarter };
