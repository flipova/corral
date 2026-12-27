'use strict';
/**
 * The ways from a phone to this computer that need a program: Tailscale, and a Cloudflare tunnel on a domain of the
 * user. What is already done, the next step, and the steps run one after the other. Nothing here asks for a password:
 * signing in happens in the browser, and installing in a terminal the user sees.
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const child = require('node:child_process');

const HOST = /^(?=.{4,190}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
// a program just installed is not yet in the PATH of VS Code
const PLACES = {
  tailscale: ['%ProgramFiles%\\Tailscale\\tailscale.exe', '/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', '/usr/bin/tailscale'],
  cloudflared: ['%ProgramFiles(x86)%\\cloudflared\\cloudflared.exe', '%ProgramFiles%\\cloudflared\\cloudflared.exe', '/usr/local/bin/cloudflared', '/opt/homebrew/bin/cloudflared', '/usr/bin/cloudflared'],
};
const DOWNLOAD = { tailscale: 'https://tailscale.com/download', cloudflare: 'https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/' };
/** Typed in a terminal, in sight; '' where the download page does better. */
const INSTALL = {
  tailscale: { win32: 'winget install --exact --id Tailscale.Tailscale', linux: 'curl -fsSL https://tailscale.com/install.sh | sh' },
  cloudflare: { win32: 'winget install --exact --id Cloudflare.cloudflared', darwin: 'brew install cloudflared' },
};

/** deps: { t, exec(program, args, options), spawn?, home?, platform?, exists? } */
function createWays(deps) {
  const { t } = deps, home = deps.home || os.homedir(), platform = deps.platform || process.platform, exists = deps.exists || fs.existsSync, spawn = deps.spawn || child.spawn;
  const program = name => PLACES[name].map(p => p.replace(/%([^%]+)%/g, (_m, k) => process.env[k] || '')).filter(p => (platform === 'win32') === p.endsWith('.exe')).find(p => exists(p)) || name;
  const folder = path.join(home, '.cloudflared');

  /**
   * Runs a program that may give an address to open, then wait for it. Resolves with { code, text, link }: at the end, or
   * as soon as the address is there when `stop` (the program is then ended).
   */
  function follow(name, args, { stop = false, timeout = 300000, onLink, host } = {}) {
    return new Promise(resolve => {
      let text = '', link = '', done = false; const p = spawn(program(name), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const end = code => { if (done) return; done = true; clearTimeout(timer); resolve({ code, text, link }); };
      const timer = setTimeout(() => { p.kill(); end(-1); }, timeout); timer.unref?.();
      const read = d => { text = (text + d).slice(-20000); const m = host.exec(text); if (m && !link) { link = m[0]; onLink?.(link); if (stop) { p.kill(); end(-2); } } };
      p.stdout.on('data', read); p.stderr.on('data', read); p.on('error', e => end(e.code === 'ENOENT' ? 127 : 1)); p.on('close', c => end(c ?? 1));
      if (!stop) follow.now = p;
    });
  }
  // the address counts once it is whole: something follows it
  const TAILSCALE = /https:\/\/login\.tailscale\.com\/[\w/?=&.%-]+(?=\s)/, CLOUDFLARE = /https:\/\/dash\.cloudflare\.com\/argotunnel\?\S+(?=\s)/;

  async function tailscale() {
    const r = await deps.exec(program('tailscale'), ['status', '--json']); let s = null; try { s = JSON.parse(r.stdout); } catch { /* not running */ }
    return { installed: r.code !== 127, state: s?.BackendState || (s?.Self?.DNSName ? 'Running' : ''), name: s?.Self?.DNSName?.replace(/\.$/, '') || '', certs: !!s?.CertDomains?.length,
      phones: Object.values(s?.Peer || {}).filter(p => /^(android|ios)$/i.test(p.OS || '')).map(p => String(p.HostName || p.DNSName || '').slice(0, 60)) };
  }
  async function cloudflare(kept, host) {
    const r = await deps.exec(program('cloudflared'), ['--version']);
    return { installed: r.code !== 127, signed: exists(path.join(folder, 'cert.pem')), ready: !!(kept?.id && kept.host === host && exists(path.join(folder, kept.id + '.json'))) };
  }
  /** A tunnel for this name and its DNS entry. An entry that exists already is never replaced. */
  async function createTunnel(host) {
    const made = await deps.exec(program('cloudflared'), ['tunnel', 'create', 'corral-' + host.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 40) + '-' + Date.now().toString(36)], { timeout: 60000 });
    const id = UUID.exec(made.stdout + made.stderr)?.[0]; if (made.code !== 0 || !id) throw Error('Cloudflare: ' + tail(made.stderr || made.stdout));
    const dns = await deps.exec(program('cloudflared'), ['tunnel', 'route', 'dns', id, host], { timeout: 60000 });
    if (dns.code !== 0) { await deps.exec(program('cloudflared'), ['tunnel', 'delete', id], { timeout: 60000 }); throw Error('Cloudflare: ' + (/already exists/i.test(dns.stderr + dns.stdout) ? host + t(' already leads elsewhere: choose another name, or remove its DNS entry.', ' mène déjà ailleurs : choisissez un autre nom, ou retirez son entrée DNS.') : tail(dns.stderr || dns.stdout))); }
    // the entry is made in the domain that was chosen when signing in: another domain would be added after the name
    const at = /\b([a-z0-9.-]+\.[a-z]{2,})\b(?= which will route|.*route to this tunnel)/i.exec(dns.stdout + dns.stderr)?.[1];
    if (at && at.toLowerCase() !== host.toLowerCase()) throw Error('Cloudflare: ' + t('the name was made as ', 'le nom a été créé sous la forme ') + at + t(': sign in with the right domain, and remove this entry.', ' : connectez-vous avec le bon domaine, et retirez cette entrée.'));
    return { id, host };
  }
  const tail = x => String(x).trim().split('\n').slice(-3).join(' ').slice(0, 400);
  /** Starts the tunnel; resolves once it is connected. `gone` when it ends by itself. */
  async function runTunnel({ id, host }, port, gone) {
    const dir = path.join(home, '.corral', 'cloudflared'); await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, id + '.yml'), q = x => JSON.stringify(String(x));
    await fsp.writeFile(file, 'tunnel: ' + q(id) + '\ncredentials-file: ' + q(path.join(folder, id + '.json')) + '\ningress:\n  - hostname: ' + q(host) + '\n    service: ' + q('http://127.0.0.1:' + port) + '\n  - service: http_status:404\n', { mode: 0o600 });
    return new Promise((resolve, reject) => {
      let text = '', up = false, closed = false; const p = spawn(program('cloudflared'), ['tunnel', '--no-autoupdate', '--config', file, 'run', id], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const stop = () => { closed = true; clearTimeout(timer); p.kill(); }, fail = m => { if (up || closed) return; stop(); reject(Error('Cloudflare: ' + m)); };
      const timer = setTimeout(() => fail(tail(text) || t('no answer', 'pas de réponse')), 40000);
      const read = d => { if (up) return; text = (text + d).slice(-8000); if (/Registered tunnel connection|Connection [\w-]+ registered/i.test(text)) { up = true; clearTimeout(timer); resolve({ stop }); } };
      p.stdout.on('data', read); p.stderr.on('data', read); p.on('error', e => fail(e.code === 'ENOENT' ? t('cloudflared is not installed.', 'cloudflared n’est pas installé.') : e.message));
      p.on('close', () => { if (up && !closed) gone(tail(text)); else fail(tail(text)); });
    });
  }
  /** For a reverse proxy of one's own. The page waits up to 25 s for news, and repositories go through. */
  const proxyExamples = (host, port) => ({
    caddy: host + ' {\n\treverse_proxy 127.0.0.1:' + port + '\n}',
    nginx: 'server {\n  listen 443 ssl;\n  server_name ' + host + ';\n  ssl_certificate     /etc/letsencrypt/live/' + host + '/fullchain.pem;\n  ssl_certificate_key /etc/letsencrypt/live/' + host + '/privkey.pem;\n  client_max_body_size 0;\n  location / {\n    proxy_pass http://127.0.0.1:' + port + ';\n    proxy_read_timeout 30m;\n    proxy_request_buffering off;\n  }\n}',
  });
  return { program, platform, tailscale, cloudflare, createTunnel, runTunnel, proxyExamples,
    serve: (args, onLink) => follow('tailscale', args, { stop: true, timeout: 45000, host: TAILSCALE, onLink }), connect: onLink => follow('tailscale', ['up'], { host: TAILSCALE, onLink }), signIn: onLink => follow('cloudflared', ['tunnel', 'login'], { host: CLOUDFLARE, onLink }),
    installer: way => ({ command: INSTALL[way][platform] || '', page: DOWNLOAD[way] }), cancel() { follow.now?.kill(); follow.now = null; } };
}
module.exports = { createWays, HOST };
