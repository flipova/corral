'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../core/deps.cjs');

test('the git dependencies of the scope become versions of GitHub Packages, and come back from corral.gitFallback', () => {
  const pkg = { name: 'app', dependencies: { '@flipova/frontend': 'github:flipova/flipova.frontend.git#main', '@flipova/foundation': '^3.3.3', react: '19.0.0' }, devDependencies: { '@flipova/backend': 'git+https://github.com/flipova/flipova.backend.git#main' } };
  const r = D.toRegistry(pkg, { scope: '@flipova', versionOf: (_n, g) => ({ 'flipova.frontend': '1.1.0', 'flipova.backend': '1.4.1' })[g.repo] || null });
  assert.equal(r.pkg.dependencies['@flipova/frontend'], '^1.1.0');
  assert.equal(r.pkg.devDependencies['@flipova/backend'], '^1.4.1');
  assert.equal(r.pkg.dependencies['@flipova/foundation'], '^3.3.3', 'a registry version is left alone');
  assert.equal(r.pkg.corral.gitFallback['@flipova/frontend'], 'github:flipova/flipova.frontend.git#main');
  const back = D.toGit(r.pkg);
  assert.equal(back.pkg.dependencies['@flipova/frontend'], 'github:flipova/flipova.frontend.git#main');
  assert.equal(back.changed.length, 2);
  assert.deepEqual(D.gitRepoOf('git@github.com:flipova/x.git'), { owner: 'flipova', repo: 'x' });
});

test('publication fields and the npmrc without any token', () => {
  const p = D.publishConfig({ name: '@flipova/frontend' }, { owner: 'flipova', repo: 'flipova.frontend' });
  assert.equal(p.publishConfig.registry, 'https://npm.pkg.github.com');
  assert.match(p.repository.url, /flipova\/flipova\.frontend\.git$/);
  const rc = D.npmrcWith('legacy-peer-deps=true\n@flipova:registry=https://old\n', '@flipova');
  assert.match(rc, /legacy-peer-deps=true/);
  assert.match(rc, /@flipova:registry=https:\/\/npm\.pkg\.github\.com/);
  assert.match(rc, /_authToken=\$\{NODE_AUTH_TOKEN\}/);
  assert.equal((rc.match(/@flipova:registry/g) || []).length, 1);
});
