'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { createWriteStream } = require('node:fs');
const { command } = require('./git.cjs');

const releaseUrl = 'https://api.github.com/repos/actions/runner/releases/latest';
const gitlabDownloads = 'https://s3.dualstack.us-east-1.amazonaws.com/gitlab-runner-downloads/';
const gitlabReleases = 'https://gitlab.com/api/v4/projects/250833/releases?per_page=1';
const archNames = { x64: 'amd64', arm64: 'arm64' };
const platforms = { linux: 'linux', darwin: 'darwin', win32: 'windows' };
const MAX_BYTES = 512 * 1024 * 1024;
const githubRedirects = ['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'];
const giteaRedirects = ['gitea.com', '4d3e0f26919f429c2b0092fb846c818a.r2.cloudflarestorage.com'];

function runnerPlatform(forge, platform, arch) {
  if (!['github', 'gitlab', 'gitea', 'forgejo'].includes(forge)) throw Error('Unsupported runner provider.');
  if (!Object.hasOwn(platforms, platform) || !Object.hasOwn(archNames, arch) ||
      (forge === 'forgejo' && platform !== 'linux')) {
    throw Error(forge === 'forgejo'
      ? 'Official Forgejo runner binaries are available for Linux x64 and arm64.'
      : 'This installer supports Linux, macOS and Windows on x64 and arm64.');
  }
  return { os: platforms[platform], cpu: archNames[arch], exe: platform === 'win32' ? '.exe' : '' };
}

function assetOf(release, platform, arch) {
  const { exe } = runnerPlatform('github', platform, arch);
  const os = { linux: 'linux', darwin: 'osx', win32: 'win' }[platform];
  const ext = exe ? '[.]zip' : '[.]tar[.]gz';
  const name = new RegExp('^actions-runner-' + os + '-' + arch + '-[0-9.]+' + ext + '$');
  const asset = release.assets?.find(asset => name.test(asset.name));
  if (!asset || !/^sha256:[a-f0-9]{64}$/i.test(asset.digest) ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > MAX_BYTES) {
    throw Error('The official release does not provide a matching archive with a SHA-256 digest.');
  }
  const url = new URL(asset.browser_download_url);
  if (url.origin !== 'https://github.com' || url.username || url.password || url.search || url.hash ||
      !/^\/actions\/runner\/releases\/download\/v[0-9.]+\//.test(url.pathname) ||
      !url.pathname.endsWith('/' + asset.name)) throw Error('Unexpected runner archive URL.');
  return asset;
}

async function download(request, source, hosts, signal) {
  let url = new URL(source);
  for (let redirects = 0; redirects < 5; redirects++) {
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !hosts.includes(url.hostname)) {
      throw Error('Unexpected redirect while downloading the official runner.');
    }
    const response = await request(url, { redirect: 'manual', signal });
    if (response.ok && response.body) return response;
    const location = response.headers.get('location');
    if (response.status < 300 || response.status >= 400 || !location) break;
    await response.body?.cancel();
    url = new URL(location, url);
  }
  throw Error('Unable to download the official runner file.');
}

async function releaseJson(request, url) {
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw Error('Unable to read the official runner release.');
  return response.json();
}

async function checksum(request, url, redirects, file) {
  const response = await download(request, url, redirects, AbortSignal.timeout(20000));
  const reader = response.body.getReader();
  let manifest = '';
  try {
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      manifest += decoder.decode(value, { stream: true });
      if (manifest.length > 256 * 1024) throw Error('The runner checksum manifest is too large.');
    }
    manifest += decoder.decode();
  } finally {
    await reader.cancel();
  }
  const matches = manifest.split(/\r?\n/).map(line => /^([a-f0-9]{64})\s+\*?([^\s]+)$/i.exec(line.trim()))
    .filter(row => row?.[2] === file);
  if (matches.length !== 1) throw Error('No unique SHA-256 checksum for the selected runner.');
  return matches[0][1].toLowerCase();
}

function stableVersion(tag) {
  const version = /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1];
  if (!version) throw Error('The official runner release has no stable version.');
  return version;
}

async function binaryOf(forge, { os, cpu, exe }, request) {
  const filename = forge + '-runner' + exe;
  if (forge === 'gitlab') {
    const [release] = await releaseJson(request, gitlabReleases);
    const base = gitlabDownloads + 'v' + stableVersion(release?.tag_name) + '/';
    const file = 'binaries/gitlab-runner-' + os + '-' + cpu + exe;
    const redirects = [new URL(base).hostname];
    const digest = await checksum(request, base + 'release.sha256', redirects, file);
    return { url: base + file, redirects, digest, filename };
  }

  const gitea = forge === 'gitea';
  const source = gitea ? 'https://gitea.com' : 'https://code.forgejo.org';
  const project = forge + '/runner';
  const release = await releaseJson(request, source + '/api/v1/repos/' + project + '/releases/latest');
  const version = stableVersion(release.tag_name);
  const file = forge + '-runner-' + version + '-' + os + '-' + cpu + exe;
  const base = source + '/' + project + '/releases/download/v' + version + '/';
  const asset = release.assets?.find(asset => asset.name === file);
  if (!asset || asset.browser_download_url !== base + file || !Number.isSafeInteger(asset.size) ||
      asset.size <= 0 || asset.size > MAX_BYTES) throw Error('The official release has no matching runner binary.');
  const redirects = gitea ? giteaRedirects : ['code.forgejo.org'];
  const manifest = gitea ? 'checksums.txt' : file + '.sha256';
  const digest = await checksum(request, base + manifest, redirects, file);
  return { url: base + file, redirects, digest, filename, size: asset.size };
}

async function installRunner(parent, {
  forge = 'github', platform = process.platform, arch = process.arch, request = fetch, run = command,
} = {}) {
  const platformInfo = runnerPlatform(forge, platform, arch);
  let file;
  if (forge === 'github') {
    const asset = assetOf(await releaseJson(request, releaseUrl), platform, arch);
    file = {
      url: asset.browser_download_url, redirects: githubRedirects,
      digest: asset.digest.slice(7).toLowerCase(), size: asset.size,
      filename: platformInfo.exe ? '.download.zip' : '.download.tar.gz',
    };
  } else {
    file = await binaryOf(forge, platformInfo, request);
  }

  const target = await fs.mkdtemp(path.join(await fs.realpath(parent), forge + '-runner-'));
  const destination = path.join(target, file.filename);
  try {
    const signal = AbortSignal.timeout(180000);
    const response = await download(request, file.url, file.redirects, signal);
    const hash = createHash('sha256');
    let bytes = 0;
    await pipeline(Readable.fromWeb(response.body), new Transform({
      transform(chunk, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > (file.size ?? MAX_BYTES)) return callback(Error('The runner file exceeds the expected size.'));
        hash.update(chunk);
        callback(null, chunk);
      },
    }), createWriteStream(destination, { flags: 'wx', mode: 0o600 }), { signal });
    if ((file.size !== undefined && bytes !== file.size) || hash.digest('hex') !== file.digest) {
      throw Error('The runner file failed SHA-256 verification.');
    }
    if (forge === 'github') {
      if (platformInfo.exe) {
        await run('powershell.exe', target, ['-NoProfile', '-NonInteractive', '-Command',
          'Expand-Archive -LiteralPath .download.zip -DestinationPath . -ErrorAction Stop']);
      } else {
        await run('tar', target, ['-xf', destination, '-C', target]);
      }
      await fs.access(path.join(target, platformInfo.exe ? 'config.cmd' : 'config.sh'));
      await fs.unlink(destination);
    } else {
      await fs.chmod(destination, 0o700);
    }
    return target;
  } catch (error) {
    await fs.rm(target, { recursive: true, force: true });
    throw error;
  }
}

function runnerCommands(forge, origin, platform = process.platform) {
  // These values come from the parsed Git remote and become terminal arguments.
  if (!/^[a-z0-9.-]+(?::\d+)?$/i.test(origin.host) ||
      !/^[a-z0-9_.-]+$/i.test(origin.repo) ||
      !/^[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*$/i.test(origin.org)) throw Error('Invalid runner destination.');
  const win = platform === 'win32';
  const prefix = win ? '.\\' : './';
  if (forge === 'github') {
    return {
      register: prefix + (win ? 'config.cmd' : 'config.sh') + ' --url https://' + origin.host + '/' + origin.org + '/' + origin.repo,
      start: prefix + (win ? 'run.cmd' : 'run.sh'),
    };
  }
  const binary = prefix + forge + '-runner' + (win ? '.exe' : '');
  const instance = 'https://' + origin.host;
  if (forge === 'gitlab') return {
    register: binary + ' register --config config.toml --url ' + instance,
    start: binary + ' run --config config.toml',
  };
  return {
    register: binary + ' register --instance ' + instance,
    start: binary + ' daemon',
    ...(forge === 'forgejo' ? { startConfigured: binary + ' daemon --config config.yml' } : {}),
  };
}

async function configureForgejoRunner(dir, origin, uuid, token) {
  if (!/^[a-z0-9.-]+(?::\d+)?$/i.test(origin.host)) throw Error('Invalid runner destination.');
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(uuid) || !/^[a-f0-9]{40}$/i.test(token)) {
    throw Error('Enter the UUID and the 40-character token shown by Forgejo.');
  }
  const url = new URL('https://' + origin.host).href;
  // JSON is a valid YAML document. The token stays in the runner's private config.
  const config = { server: { connections: { forgejo: { url, uuid, token } } } };
  await fs.writeFile(path.join(dir, 'config.yml'), JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}

module.exports = { assetOf, installRunner, runnerCommands, runnerPlatform, configureForgejoRunner };
