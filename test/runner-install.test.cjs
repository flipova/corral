const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { installRunner } = require('../core/runner-install.cjs');

const name = 'actions-runner-linux-arm64-2.0.0.tar.gz';
const data = 'synthetic archive';
const asset = { name, size: Buffer.byteLength(data), digest: 'sha256:' + createHash('sha256').update(data).digest('hex'),
  browser_download_url: 'https://github.com/actions/runner/releases/download/v2.0.0/' + name };

test('runner installation verifies the download before extraction and cleans up errors', async t => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-installer-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  let contents = data;
  let extracts = 0;
  let record = asset;
  const options = {
    platform: 'linux', arch: 'arm64',
    request: async url => String(url).startsWith('https://api.github.com') ?
      Response.json({ assets: [record] }) : new Response(contents),
    run: async (_executable, cwd) => { extracts++; await fs.writeFile(path.join(cwd, 'config.sh'), 'fixture'); },
  };
  const installed = await installRunner(parent, options);
  assert.deepEqual(await fs.readdir(installed), ['config.sh']);
  contents = data.replace('synthetic', 'incorrect');
  await assert.rejects(installRunner(parent, options), /SHA-256/);
  record = { ...asset, browser_download_url: 'https://unrelated.invalid/' + name };
  await assert.rejects(installRunner(parent, options), /Unexpected runner archive URL/);
  assert.equal(extracts, 1);
  assert.equal((await fs.readdir(parent)).length, 1);
});

test('Windows uses the official release ZIP checksum and native PowerShell extraction', async t => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-installer-win-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const zip = 'actions-runner-win-arm64-2.0.0.zip';
  const record = { ...asset, name: zip, browser_download_url: asset.browser_download_url.replace(name, zip) };
  const dir = await installRunner(parent, {
    platform: 'win32', arch: 'arm64',
    request: async url => String(url).startsWith('https://api.github.com') ?
      Response.json({ assets: [asset, record] }) : new Response(data),
    run: async (executable, cwd, args) => {
      assert.equal(executable, 'powershell.exe');
      assert.match(args.at(-1), /Expand-Archive -LiteralPath [.]download[.]zip/);
      assert.equal(await fs.readFile(path.join(cwd, '.download.zip'), 'utf8'), data);
      await fs.writeFile(path.join(cwd, 'config.cmd'), 'fixture');
    },
  });
  assert.deepEqual(await fs.readdir(dir), ['config.cmd']);
});

test('GitLab, Gitea and Forgejo install verified binaries under the chosen directory', async t => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-forge-installer-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const digest = asset.digest.slice(7);
  const version = '2.0.0';
  const cases = [
    { forge: 'gitlab', platform: 'win32', file: 'binaries/gitlab-runner-windows-arm64.exe', manifest: 'release.sha256' },
    { forge: 'gitea', platform: 'darwin', file: 'gitea-runner-2.0.0-darwin-arm64', manifest: 'checksums.txt' },
    { forge: 'forgejo', platform: 'linux', file: 'forgejo-runner-2.0.0-linux-arm64', manifest: 'forgejo-runner-2.0.0-linux-arm64.sha256' },
  ];
  for (const { forge, platform, file, manifest } of cases) {
    await t.test(forge, async () => {
      const base = forge === 'gitlab'
        ? 'https://s3.dualstack.us-east-1.amazonaws.com/gitlab-runner-downloads/v' + version + '/'
        : 'https://' + (forge === 'gitea' ? 'gitea.com' : 'code.forgejo.org') + '/' + forge + '/runner/releases/download/v' + version + '/';
      const release = { tag_name: 'v' + version, assets: [{ name: file, size: asset.size, browser_download_url: base + file }] };
      let payload = data;
      const options = {
        forge, platform, arch: 'arm64',
        request: async url => {
          url = String(url);
          if (url.includes('/api/')) return Response.json(forge === 'gitlab' ? [release] : release);
          if (url === base + manifest) return new Response(digest + '\t' + file + '\n');
          assert.equal(url, base + file);
          return new Response(payload);
        },
        run: () => assert.fail('binary releases do not use an extractor'),
      };
      const installed = await installRunner(parent, options);
      const executable = path.join(installed, forge + '-runner' + (platform === 'win32' ? '.exe' : ''));
      assert.equal(await fs.readFile(executable, 'utf8'), data);
      if (process.platform !== 'win32') assert.equal((await fs.stat(executable)).mode & 0o777, 0o700);
      const entries = await fs.readdir(parent);
      payload = data.replace('synthetic', 'incorrect');
      await assert.rejects(installRunner(parent, options), /SHA-256/);
      assert.deepEqual(await fs.readdir(parent), entries);
    });
  }
});

test('runner commands use local state and Forgejo credentials stay in a private file', async t => {
  const { runnerCommands, configureForgejoRunner } = require('../core/runner-install.cjs');
  const origin = { host: 'forge.example:8443', org: 'group', repo: 'project' };
  assert.equal(runnerCommands('github', origin, 'win32').register,
    '.\\config.cmd --url https://forge.example:8443/group/project');
  assert.equal(runnerCommands('gitlab', origin, 'win32').register,
    '.\\gitlab-runner.exe register --config config.toml --url https://forge.example:8443');
  assert.equal(runnerCommands('gitea', origin, 'linux').start, './gitea-runner daemon');
  assert.equal(runnerCommands('forgejo', origin, 'linux').startConfigured,
    './forgejo-runner daemon --config config.yml');
  assert.throws(() => runnerCommands('gitlab', { ...origin, host: 'forge.example&echo' }), /Invalid runner destination/);

  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'corral-forgejo-config-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const uuid = '11111111-2222-3333-4444-555555555555';
  const token = 'a'.repeat(40);
  await assert.rejects(configureForgejoRunner(root, origin, uuid, 'invalid'), /40-character/);
  await configureForgejoRunner(root, origin, uuid, token);
  const file = path.join(root, 'config.yml');
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')).server.connections.forgejo,
    { url: 'https://forge.example:8443/', uuid, token });
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  await assert.rejects(configureForgejoRunner(root, origin, uuid, token), { code: 'EEXIST' });
});
