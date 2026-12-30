'use strict';
// A project whose .npmrc reads ${NODE_AUTH_TOKEN} (what GitHub documents) wins over --userconfig: the install leaves its
// read-only token in that variable, and the publication must go out with its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

/** The script of the last step of a composite action. */
function lastRun(id) {
  const text = fs.readFileSync(path.join(__dirname, '..', 'data', 'ci-lib', id, 'action.yml'), 'utf8');
  const lines = text.slice(text.lastIndexOf('run: |\n') + 7).split('\n'), pad = /^ */.exec(lines[0])[0].length;
  return lines.map(l => l.slice(pad)).join('\n');
}

for (const id of ['publish-github-packages', 'npm-publish-private']) {
  test(id + ': published with the token of the delivery, whatever the .npmrc of the project says', { skip: process.platform === 'win32' }, async () => {
    const seen = [];
    const server = http.createServer((req, res) => {
      if (req.method === 'PUT') seen.push(req.headers.authorization);
      req.resume().on('end', () => { res.statusCode = req.method === 'PUT' ? 201 : 404; res.end('{}'); });
    });
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    const host = '127.0.0.1:' + server.address().port, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-publish-'));
    try {
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: '@acme/lib', version: '1.0.0' }));
      fs.writeFileSync(path.join(dir, '.npmrc'), '//' + host + '/:_authToken=${NODE_AUTH_TOKEN}\n');
      const env = { ...process.env, NODE_AUTH_TOKEN: 'read-only', NPM_TOKEN: 'can-write', NPM_ACCESS: 'restricted', NPM_REGISTRY: 'http://' + host + '/', NPM_DIST_TAG: '', RELEASE_CHANNEL: 'latest', PKG_DIRS: '.', RUNNER_TEMP: dir, npm_config_cache: path.join(dir, 'cache'), NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' };
      let said = '';
      const code = await new Promise(done => {
        const p = spawn('bash', ['-c', lastRun(id)], { cwd: dir, env });
        p.stdout.on('data', d => { said += d; }); p.stderr.on('data', d => { said += d; }); p.on('close', done);
      });
      assert.equal(code, 0, said);
      assert.deepEqual(seen, ['Bearer can-write']);
    } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  });
}
