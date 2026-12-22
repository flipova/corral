'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
async function inside(root, relative) {
  const base = await fs.realpath(root);
  const target = path.resolve(base, relative);
  const rel = path.relative(base, target);
  if (!rel || rel.startsWith('..'+path.sep) || rel === '..' || path.isAbsolute(rel)) throw Error('Path outside repository');
  const actual = await fs.realpath(target);
  const check = path.relative(base, actual);
  if (check.startsWith('..'+path.sep) || check === '..' || path.isAbsolute(check)) throw Error('Symlink outside repository');
  return actual;
}
function parseRepos(text) {
  return [...new Set(text.split(/\r?\n/).map(x=>x.trim()).filter(x=>/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(x)))];
}
const standardFiles = [
  'README.md', 'LICENSE', 'ENVIRONMENT.md', 'CHANGES.md', 'DOCS.md',
  'repos.txt', 'ci/ci.yml', '.github/workflows/release.yml', '.gitlab-ci.yml',
  'corral.product.json', 'corral.release.json', 'corral.work.json',
  'corral.policy.json', 'corral.ecosystems.json', 'corral.licenses.json', 'corral.ai.json',
];
async function inventory(root) {
  const names = new Set(standardFiles);
  for (const name of await fs.readdir(root)) {
    if (/^corral(?:[.][a-zA-Z0-9_-]+)*[.]json$/.test(name)) names.add(name);
  }
  return Promise.all([...names].map(async name => {
    try {
      const file = await inside(root, name);
      return { name, exists: (await fs.stat(file)).isFile() };
    } catch (error) {
      return { name, exists: false, detail: error.code === 'ENOENT' ? undefined : error.message };
    }
  }));
}
async function inspectCI(root) {
  const file=await inside(root,'ci/ci.yml');
  const text=await fs.readFile(file,'utf8');
  const hash=crypto.createHash('sha256').update(text.replace(/\r\n/g,'\n')).digest('hex').slice(0,16);
  let workflow='';
  try { workflow=await fs.readFile(await inside(root,'.github/workflows/release.yml'),'utf8'); } catch {}
  const declared=/^# corral-pipeline .*? ci:([a-f0-9]+)/m.exec(workflow)?.[1];
  return [{name:'CI contract',ok:true,detail:hash},{name:'Generated workflow fingerprint',ok:declared===hash,detail:declared||'Not a recognized generated workflow'}];
}
const semverTag = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?$/;
/**
 * A release tag: an optional series prefix, then SemVer. `v1.2.0`, `1.2.0`, `api-v1.2.0`, `api/v1.2.0`,
 * `@org/app@1.2.0` (the package@version form of npm workspaces and changesets). The prefix is safe as a git ref.
 */
const releaseTag = new RegExp('^((?:[@A-Za-z0-9][@A-Za-z0-9._/-]*?[@/_-])?v?)' + semverTag.source.slice(3));
function splitTag(tag) {
  const value = String(tag || '');
  const m = releaseTag.exec(value);
  if (!m || /\.\.|\/\/|\/\.|@\{|\.lock(?:\/|$)/.test(value) || value.length > 200) return null;
  return { prefix: m[1], major: +m[2], minor: +m[3], patch: +m[4], pre: m[5] || '', version: value.slice(m[1].replace(/v$/, '').length).replace(/^v/, '') };
}
const stages = ['alpha', 'beta', 'rc', 'stable'];

function nextVersion(value, bump, stage = 'stable') {
  const match = semverTag.exec(value);
  if (!match) throw Error('Invalid version');
  if (!stages.includes(stage)) throw Error('Invalid release channel');
  let [major, minor, patch] = match.slice(1, 4).map(BigInt);
  let sequence = 1n;
  if (bump === 'major') { major++; minor = 0n; patch = 0n; }
  else if (bump === 'minor') { minor++; patch = 0n; }
  else if (bump === 'patch') patch++;
  else if (bump === 'promote') {
    const current = /^(alpha|beta|rc)(?:[.]?(0|[1-9]\d*))?$/.exec(match[4] || '');
    if (!current || stages.indexOf(stage) < stages.indexOf(current[1])) {
      throw Error('Select the same or a later channel for an alpha, beta or RC version.');
    }
    if (stage === current[1]) sequence = BigInt(current[2] || 0) + 1n;
  } else throw Error('Invalid increment');
  const base = [major, minor, patch].join('.');
  return stage === 'stable' ? base : base + '-' + stage + '.' + sequence;
}
module.exports = { inside, parseRepos, inventory, inspectCI, nextVersion, semverTag, releaseTag, splitTag };
