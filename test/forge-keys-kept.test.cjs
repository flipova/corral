'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFleetForge } = require('../core/fleetforge.cjs');

test('the keys of a repository are read once for the actions that follow, and again after a change from here', async () => {
  const seen = [];
  const forge = createFleetForge({ env: () => ({ CORRAL_HOST: 'gitlab.com', CORRAL_ORG: 'o', CORRAL_TOKEN: 'x' }), processEnv: {}, starterOrigin: async () => '', secrets: { get: async () => '' },
    request: async (url, init) => { seen.push(init.method + ' ' + new URL(url).pathname); return new Response(init.method === 'DELETE' ? '' : JSON.stringify(/projects/.test(url) ? [{ key: 'TOKEN', masked: true, environment_scope: '*' }] : []), { status: 200 }); } });
  const r = { host: 'gitlab.com', org: 'o', repo: 'r' }, count = () => seen.filter(x => /projects.*variables$/.test(x) && x.startsWith('GET')).length;
  const first = await forge.ciKeys(r); first.keys.length = 0;
  assert.equal((await forge.ciKeys(r, { maxAge: 60 })).keys[0].key, 'TOKEN', 'a copy: what a plugin does with it changes nothing'); assert.equal(count(), 1);
  await forge.ciKeys(r); assert.equal(count(), 2, 'without maxAge, the forge is read');
  await forge.ciRemove(r, { level: 'repository', key: 'TOKEN', kind: 'secret' });
  await forge.ciKeys(r, { maxAge: 60 }); assert.equal(count(), 3, 'a deletion is seen at once');
  const other = { ...r, repo: 'other' }; await forge.ciKeys(other); const before = seen.length; await forge.ciRemove(r, { level: 'repository', key: 'TOKEN', kind: 'secret' }); seen.length = before; await forge.ciKeys(other, { maxAge: 60 }); assert.equal(seen.length, before, 'the other repositories are not read again');
});
