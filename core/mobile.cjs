'use strict';
/**
 * Corral on a phone: a small web server in the extension, that gives the phone the same page as the panel (media/) and
 * carries the same messages. A phone is one more view of the host; `core/ui.cjs` sends it the questions of its own work.
 *
 *  - Off until it is turned on. Three ways in: Tailscale (a private network, a real certificate), an https address of
 *    one's own (a tunnel, a reverse proxy) that leads to 127.0.0.1, or the same Wi-Fi with a certificate of this computer.
 *    Plain http is never served beyond this computer.
 *  - A phone is paired with a code (10 characters, 5 minutes, 5 tries, once) AND an answer given in VS Code. It gets a
 *    token of its own; only its SHA-256 is kept here. Removing the phone ends its session at once.
 *  - Messages: POST to send, a GET that waits to receive (numbered: a phone that slept gets what it missed). Nothing but
 *    https is needed, whatever stands between.
 *  - With the computer off, the page kept by the phone talks to the forge itself: `pack` gives it, only when allowed for
 *    that phone, the addresses and the forge tokens of the fleet. Never the vault.
 */
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const os = require('node:os');
const fs = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');

const KEY = 'corral:mobile', DEVICES = 'corral:mobile:devices', CERT = 'corral:mobile:cert';
const PORT = 7717, TS_PORT = 8443, INSTALL_MS = 20 * 60 * 1000;
const PAIR_MS = 5 * 60 * 1000, WAIT_MS = 25000, IDLE_MS = 10 * 60 * 1000, ASK_MS = 15 * 60 * 1000;
const MAX_BODY = 12 * 1024 * 1024, MAX_FILE = 1024 * 1024, MAX_QUEUE = 3000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const sha = x => crypto.createHash('sha256').update(x).digest('hex');
const { localAddresses, routeAddress, inWsl, windowsRule } = require('./lan.cjs');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const code = () => Array.from(crypto.randomBytes(10), b => ALPHABET[b % 32]).join('');
const TYPES = { '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff': 'font/woff', '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json' };
const SCRIPTS = ['icons.js', 'i18n.js', 'graph.js', 'markdown-it.min.js', 'editor.js', 'pages.js', 'repo.js', 'corral.js', 'vendor/mermaid.min.js'];
/** The parts of Corral the phone runs by itself. */
const MODULES = ['core/fleetforge.cjs', 'core/environments.cjs', 'core/vaultplan.cjs', 'core/sealedbox.cjs', 'core/github-rate.cjs', 'core/remote.cjs', 'core/infrastructure.cjs', 'core/project.cjs', 'core/monitor.cjs'];

/**
 * deps: { root (folder of the extension), state (Memento), secrets, bind(view) → Disposable, ui (core/ui.cjs), lang(),
 *   mode(), isTrusted(), confirmAtComputer(text, detail, buttons) → the button, exec(program, args) → { code, stdout, stderr },
 *   pack() → what works without the computer, changed(), workspace() → its folder, saved(file),
 *   sync (core/syncer.cjs), local: { port, control } when this Corral runs on the phone itself (standalone/): only 127.0.0.1,
 *   terminal(m, tell) there, for the programs it runs, typeInTerminal(title, command) and openUrl(url) for the setup of a way,
 *   noCheck, spawn for the tests }
 */
function createMobile(deps) {
  const t = (en, fr) => (deps.lang() === 'fr' ? fr : en);
  let server = null, live = null, problem = '', pairing = null, starting = null, install = null;
  const sessions = new Map();
  const ways = require('./ways.cjs').createWays({ t, exec: deps.exec, spawn: deps.spawn }), { HOST } = require('./ways.cjs');
  let setup = null, tunnel = null, consent = '';
  const config = () => (deps.local ? { enabled: true, via: 'local', address: '', port: deps.local.port } : { enabled: false, via: '', address: '', port: PORT, ...deps.state.get(KEY, {}) });
  const devices = () => deps.state.get(DEVICES, []);
  const saveDevices = list => deps.state.update(DEVICES, list);

  // ---- one phone, one view -------------------------------------------------------------------------------------------
  function openSession(device, client) {
    for (const s of sessions.values()) if (s.device === device.id && s.client === client) return s;
    const queue = []; const asks = new Map(); const files = new Map(); const handlers = new Set(); const seen = new Set();
    let n = 0, waiter = null, subscription = null;
    const s = {
      id: crypto.randomBytes(18).toString('base64url'), device: device.id, client, at: Date.now(),
      tell(message) {
        if (s.closed) return;
        queue.push({ n: ++n, m: message });
        if (queue.length > MAX_QUEUE) { close(s); return; } // a phone gone for long starts again from a fresh state
        waiter?.();
      },
      /** A question; the answer, or undefined when the phone closes it or never comes back. */
      ask(kind, payload, check) {
        if (s.closed) return Promise.resolve(undefined);
        const id = crypto.randomUUID();
        return new Promise(resolve => {
          const timer = setTimeout(() => end(undefined), ASK_MS); timer.unref?.();
          const end = value => { clearTimeout(timer); asks.delete(id); resolve(value === null ? undefined : value); };
          asks.set(id, { end, check });
          s.tell({ type: 'mobile:ask', id, kind, ...payload });
        });
      },
      /** A file to read on the phone, and to change when it is one of the disk: it alone can be written back. */
      file({ path: file, text, readonly }) {
        if (Buffer.byteLength(text) > MAX_FILE || text.includes('\0')) { s.tell({ type: 'toast', tone: 'info', text: t('Too large, or not a text: open it on the computer.', 'Trop gros, ou pas un texte : ouvrez-le sur l’ordinateur.') }); return; }
        const id = crypto.randomUUID();
        if (file && !readonly) files.set(id, { file, was: sha(text) });
        s.tell({ type: 'mobile:file', id, name: path.basename(file || '') || t('Preview', 'Aperçu'), path: file, text, editable: !!file && !readonly });
      },
      async receive(id, m) {
        if (seen.has(id)) return; // sent again after a lost answer
        seen.add(id);
        if (typeof m?.type !== 'string') return;
        if (m.type === 'mobile:answer') { asks.get(m.id)?.end(m.value); return; }
        if (m.type === 'mobile:check') { const a = asks.get(m.id); s.tell({ type: 'mobile:checked', id: m.id, seq: m.seq, error: a?.check ? String(await a.check(m.value) || '') : '' }); return; }
        if (m.type === 'mobile:dir') { s.tell({ type: 'mobile:dir', id: m.id, ...(await listDir(m.path, m.all)) }); return; }
        if (/^mobile:file:/.test(m.type)) { await onFile(m).catch(e => s.tell({ type: 'toast', tone: 'bad', text: e.message })); s.tell({ type: 'mobile:dir', id: m.id, done: true }); return; }
        if (/^mobile:term/.test(m.type)) { if (deps.terminal) deps.terminal(m, s.tell); return; }
        if (m.type === 'mobile:save') { await saveFile(m).catch(e => s.tell({ type: 'toast', tone: 'bad', text: e.message })); return; }
        // a question of this work goes to this phone (core/ui.cjs)
        await deps.ui.withRemote(s, () => Promise.all([...handlers].map(h => h(m)))).catch(e => s.tell({ type: 'toast', tone: 'bad', text: e.message }));
        s.tell({ type: 'mobile:settled', id });
      },
      take(after) { while (queue.length && queue[0].n <= after) queue.shift(); return queue.slice(0, 400); },
      wait(ms) { return new Promise(resolve => { const timer = setTimeout(done, ms); function done() { clearTimeout(timer); if (waiter === done) waiter = null; resolve(); } waiter?.(); waiter = done; }); },
      dispose() { s.closed = true; for (const a of [...asks.values()]) a.end(undefined); subscription?.dispose?.(); waiter?.(); },
    };
    async function saveFile(m) {
      const f = files.get(m.id);
      if (!f || typeof m.text !== 'string') throw Error(t('This file is no longer open.', 'Ce fichier n’est plus ouvert.'));
      if (Buffer.byteLength(m.text) > MAX_FILE) throw Error(t('Too large.', 'Trop gros.'));
      if (sha(await fs.readFile(f.file, 'utf8').catch(() => '')) !== f.was) throw Error(t('The file changed on the computer since: open it again.', 'Le fichier a changé sur l’ordinateur depuis : rouvrez-le.'));
      const tmp = f.file + '.' + process.pid + '.tmp';
      await fs.writeFile(tmp, m.text, { mode: (await fs.stat(f.file)).mode }); await fs.rename(tmp, f.file);
      f.was = sha(m.text); deps.saved?.(f.file);
      s.tell({ type: 'mobile:saved', id: m.id });
    }
    /** Opens, creates, renames, puts aside: in the workspace only, never inside .git. */
    async function onFile(m) {
      const root = await fs.realpath(deps.workspace?.() || ''), inside = async p => { const at = path.resolve(String(p)), real = path.join(await fs.realpath(path.dirname(at)), path.basename(at)), rel = path.relative(root, real); if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || rel.split(path.sep).includes('.git')) throw Error(t('Only the files of the workspace.', 'Seulement les fichiers de l’espace de travail.')); return real; };
      const file = await inside(m.path), op = m.type.slice(12);
      if (op === 'open') { const st = await fs.stat(file); if (!st.isFile()) return; if (st.size > MAX_FILE) throw Error(t('Too large to open here.', 'Trop gros pour s’ouvrir ici.')); s.file({ path: file, text: await fs.readFile(file, 'utf8') }); }
      if (op === 'new') { if (m.dir) await fs.mkdir(file); else await (await fs.open(file, 'wx')).close(); }
      if (op === 'rename') { const to = await inside(m.to); if (await fs.lstat(to).then(() => true, () => false)) throw Error(path.basename(to) + ': ' + t('already there', 'existe déjà')); await fs.rename(file, to); }
      if (op === 'trash') { const bin = path.join(root, '.corral-trash'); await fs.mkdir(bin, { recursive: true }); await fs.rename(file, path.join(bin, new Date().toISOString().replace(/[:.]/g, '-') + '-' + path.basename(file))); }
    }
    // what bind() of the extension expects of a webview
    s.view = {
      options: {}, html: '', cspSource: '', remote: s,
      asWebviewUri: uri => uri,
      onDidReceiveMessage: h => { handlers.add(h); return { dispose: () => handlers.delete(h) }; },
      postMessage: async m => {
        if (s.closed) throw Error('closed');
        // a value of the vault goes to the screen that asked for it, not to every phone
        if (/^vault:(value|resolved)$/.test(m?.type) && deps.ui.remote() !== s) return true;
        s.tell(m); return true;
      },
    };
    sessions.set(s.id, s);
    subscription = deps.bind(s.view);
    deps.changed?.();
    return s;
  }
  function close(s) { if (!sessions.delete(s.id)) return; s.dispose(); deps.changed?.(); }
  const sweep = setInterval(() => { for (const s of sessions.values()) if (Date.now() - s.at > IDLE_MS) close(s); if (pairing && pairing.until < Date.now()) { pairing = null; deps.changed?.(); } }, 30000);
  sweep.unref?.();

  async function listDir(wanted, all) {
    const dir = path.resolve(wanted ? String(wanted) : all && deps.workspace?.() || os.homedir());
    try {
      const real = (await fs.stat(dir)).isDirectory() ? dir : path.dirname(dir);
      const entries = (await fs.readdir(real, { withFileTypes: true })).filter(e => (all ? e.name !== '.git' : !e.name.startsWith('.'))).slice(0, 1000).map(e => ({ name: e.name, dir: e.isDirectory(), path: path.join(real, e.name) }));
      return { path: real, up: path.dirname(real) === real ? '' : path.dirname(real), entries: entries.sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name)) };
    } catch (e) { return { path: dir, up: path.dirname(dir), entries: [], error: e.message }; }
  }

  // ---- pairing -------------------------------------------------------------------------------------------------------
  const wrong = () => Object.assign(Error(t('Code refused: ask for a new one on the computer.', 'Code refusé : demandez-en un nouveau sur l’ordinateur.')), { status: 403 });
  async function pair({ code: given, name }) {
    const p = pairing;
    if (!p || p.until < Date.now() || p.busy) throw wrong();
    const typed = String(given || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!same(sha(typed), sha(p.code))) { if (++p.tries >= 5) { pairing = null; deps.changed?.(); } throw wrong(); }
    p.busy = true; // once, whatever the answer
    const label = String(name || '').replace(/[^\p{L}\p{N} ._()-]/gu, '').trim().slice(0, 40) || t('Phone', 'Téléphone');
    const plain = t('Allow', 'Autoriser'), full = t('Allow, computer off as well', 'Autoriser, même ordinateur éteint');
    const answer = deps.local ? full : await deps.confirmAtComputer(t('Allow "', 'Autoriser « ') + label + t('" to use Corral?', ' » à utiliser Corral ?'),
      t('This phone will do everything this Corral does: repositories, pipelines, plugins, and the vault once it is unlocked.\n\n"Computer off as well" also gives it the forge tokens of the fleet, kept encrypted on the phone, to act on the forge by itself. If the phone is lost: remove it here, and revoke the token on the forge.',
        'Ce téléphone fera tout ce que fait ce Corral : dépôts, pipelines, plugins, et le coffre une fois déverrouillé.\n\n« Même ordinateur éteint » lui donne aussi les jetons de forge de la flotte, gardés chiffrés sur le téléphone, pour agir seul sur la forge. Téléphone perdu : retirez-le ici, et révoquez le jeton sur la forge.'), [plain, full]);
    if (pairing === p) pairing = null;
    if (![plain, full].includes(answer)) { deps.changed?.(); throw Object.assign(Error(t('Refused on the computer.', 'Refusé sur l’ordinateur.')), { status: 403 }); }
    const token = crypto.randomBytes(32).toString('base64url');
    const device = { id: crypto.randomUUID(), name: label, hash: sha(token), offline: answer === full, created: Date.now(), seen: Date.now() };
    await saveDevices([...devices(), device]);
    deps.changed?.();
    return { token, id: device.id, name: label, offline: device.offline, computer: os.hostname() };
  }
  /**
   * Corral on the phone itself: a command to type there, that works once, for twenty minutes. Asked at the computer:
   * this phone will then hold the whole workspace.
   */
  async function startInstall(name) {
    if (!live || deps.local) throw Error(t('Turn the access on first.', 'Activez d’abord l’accès.'));
    const go = t('Allow', 'Autoriser');
    const yes = await deps.confirmAtComputer(t('Install Corral and this workspace on "', 'Installer Corral et cet espace de travail sur « ') + name + t('"?', ' » ?'),
      t('The phone will hold, and keep in step with this computer: the starter folder, the repositories chosen there with their work in progress, corral.env, corral.vault (still encrypted: its passphrase stays with you) and the forge tokens.\n\nIf it is lost: remove it here, and revoke the tokens on the forge.',
        'Le téléphone détiendra, et gardera en phase avec cet ordinateur : le dossier de départ, les dépôts choisis sur place avec leur travail en cours, corral.env, corral.vault (toujours chiffré : sa phrase de passe reste avec vous) et les jetons de forge.\n\nS’il est perdu : retirez-le ici, et révoquez les jetons sur la forge.'), [go]);
    if (yes !== go) throw Error(t('Refused on the computer.', 'Refusé sur l’ordinateur.'));
    install = { code: code() + code(), until: Date.now() + INSTALL_MS, name, tries: 0 };
    const c = live.via === 'wifi' ? await certificate([]) : null;
    const pin = c && 'sha256//' + crypto.createHash('sha256').update(new crypto.X509Certificate(c.cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
    install.ca = c?.cert || ''; install.pin = pin || '';
    const link = live.address + '/install/' + install.code;
    install.command = 'curl -fsS' + (c ? "k --pinnedpubkey '" + pin + "'" : '') + ' ' + link + ' | sh';
    return { command: install.command, link, qr: require('./qr.cjs').svgPath(link), until: install.until };
  }
  const installOf = given => { const p = install; if (!p || p.until < Date.now() || !same(sha(String(given)), sha(p.code))) { if (p && ++p.tries >= 10) install = null; throw Object.assign(Error(t('This installation has expired: ask for it again.', 'Cette installation a expiré : redemandez-la.')), { status: 404 }); } return p; };
  async function finishInstall({ code: given, name }) {
    const p = installOf(given); install = null;
    const token = crypto.randomBytes(32).toString('base64url');
    const device = { id: crypto.randomUUID(), name: (String(name || '').replace(/[^\p{L}\p{N} ._()-]/gu, '').trim().slice(0, 40) || p.name) + ' · Corral', hash: sha(token), offline: true, workspace: true, created: Date.now(), seen: Date.now() };
    await saveDevices([...devices(), device]); deps.changed?.();
    return { token, id: device.id, name: os.hostname() };
  }
  /** What the QR code of the installation opens on the phone: the command, there, with its button. */
  function installPage(p) {
    const nonce = crypto.randomBytes(16).toString('base64'), e = x => String(x).replace(/[&<>"]/g, c => '&#' + c.charCodeAt(0) + ';');
    const html = '<!doctype html><html lang="' + deps.lang() + '"><head><meta charset="utf-8"><title>Corral</title><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/media/corral.css"><link rel="stylesheet" href="/media/mobile.css"></head>'
      + '<body class="phone"><main class="install-page stack"><img src="/media/corral.svg" alt="" width="44" height="44"><h1>' + e(t('Install Corral on this phone', 'Installer Corral sur ce téléphone')) + '</h1>'
      + '<p id="ios" class="note warn" hidden>' + e(t('Android only: iOS lets no app run git or Node.js.', 'Android seulement : iOS ne laisse aucune app lancer git ou Node.js.')) + '</p>'
      + '<ol><li>' + e(t('Termux, from F-Droid (not from the Play Store): ', 'Termux, depuis F-Droid (pas depuis le Play Store) : ')) + '<a href="https://f-droid.org/packages/com.termux/">F-Droid</a></li>'
      + '<li>' + e(t('Copy the command:', 'Copiez la commande :')) + '<textarea id="command" class="input" readonly rows="5" aria-label="' + e(t('Command', 'Commande')) + '">' + e(p.command) + '</textarea><button id="copy" type="button" class="btn primary">' + e(t('Copy', 'Copier')) + '</button></li>'
      + '<li>' + e(t('Open Termux, hold the screen, Paste, then Enter. Corral opens in the browser.', 'Ouvrez Termux, appui long sur l’écran, Coller (Paste), puis Entrée. Corral s’ouvre dans le navigateur.')) + '</li></ol>'
      + '<p class="faint small">' + e(t('Works once, until ', 'Sert une fois, jusqu’à ') + new Date(p.until).toLocaleTimeString(deps.lang(), { hour: '2-digit', minute: '2-digit' })) + '</p></main>'
      + '<script nonce="' + nonce + '">var c=document.getElementById("command"),b=document.getElementById("copy");document.getElementById("ios").hidden=!/iPhone|iPad/.test(navigator.userAgent);'
      + 'b.onclick=function(){var done=function(){b.textContent=' + JSON.stringify(t('Copied', 'Copié')) + '};var old=function(){c.focus();c.setSelectionRange(0,c.value.length);if(document.execCommand("copy"))done()};navigator.clipboard?navigator.clipboard.writeText(c.value).then(done,old):old()}</script></body></html>';
    return [html, { 'Content-Security-Policy': "default-src 'none'; img-src 'self'; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'nonce-" + nonce + "'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'" }];
  }
  function startPairing() {
    if (!live) throw Error(t('Turn the access on first.', 'Activez d’abord l’accès.'));
    pairing = { code: code(), until: Date.now() + PAIR_MS, tries: 0 };
    deps.changed?.();
    return pairing;
  }

  // ---- files of the page ---------------------------------------------------------------------------------------------
  let built = null;
  /** What the phone keeps to work without the computer, under one version: the hash of everything. */
  async function files() {
    if (built) return built;
    const map = new Map();
    const read = f => fs.readFile(path.join(deps.root, f));
    for (const f of [...SCRIPTS, 'corral.css', 'mobile.css', 'mobile.js', 'mobile-tools.js', 'mobile-fit.js', 'mobile-host.js', 'corral.svg', 'icon.png', 'mobile-192.png', 'mobile-512.png']) map.set('/media/' + f, await read('media/' + f));
    map.set('/services/forge.mjs', await read('services/forge.mjs'));
    const modules = await Promise.all(MODULES.map(async f => JSON.stringify(f) + ': function (require, module, exports) {\n' + (await read(f)).toString('utf8') + '\n}'));
    // `import('../services/forge.mjs')` of these modules is relative to this file: /app/modules.js
    map.set('/app/modules.js', Buffer.from('window.corralModules = {\n' + modules.join(',\n') + '\n};\nwindow.corralPluginRunner = ' + JSON.stringify((await read('core/plugin-runner.cjs')).toString('utf8')) + ';\n'));
    map.set(SANDBOX, await read('media/mobile-sandbox.js'));
    const version = sha(Buffer.concat([...map.values(), await read('media/mobile-sw.js')])).slice(0, 12);
    const list = [...map.keys()];
    map.set('/sw.js', Buffer.from('const VERSION = ' + JSON.stringify(version) + ';\nconst FILES = ' + JSON.stringify(list.map(f => f + '?v=' + version)) + ';\n' + (await read('media/mobile-sw.js')).toString('utf8')));
    built = { map, version, zipped: new Map() };
    return built;
  }
  const page = v => '<!doctype html><html lang="' + deps.lang() + '"><head><meta charset="utf-8"><title>Corral</title><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">'
    + '<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#1d1f23" media="(prefers-color-scheme: dark)"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">'
    + '<link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/media/corral.svg?v=' + v + '"><link rel="apple-touch-icon" href="/media/mobile-192.png?v=' + v + '">'
    + '<link rel="stylesheet" href="/media/corral.css?v=' + v + '"><link rel="stylesheet" href="/media/mobile.css?v=' + v + '"></head><body class="phone" data-mode="' + deps.mode() + '"' + (deps.local ? ' data-local' : '') + ' data-version="' + v + '"><div id="shell"></div>'
    + ['/app/modules.js', '/media/icons.js', '/media/mobile-host.js', '/media/mobile-tools.js', '/media/mobile-fit.js', '/media/mobile.js'].map(f => '<script src="' + f + '?v=' + v + '"></script>').join('')
    + '<template id="corral-scripts">' + SCRIPTS.filter(f => f !== 'icons.js').map(f => '/media/' + f + '?v=' + v).join(' ') + '</template></body></html>';
  const manifest = () => JSON.stringify({ name: 'Corral', short_name: 'Corral', start_url: '/', scope: '/', display: 'standalone', background_color: '#ffffff', theme_color: '#ffffff', icons: [{ src: '/media/mobile-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' }, { src: '/media/mobile-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }] });
  // `connect-src https:` : with the computer off the page talks to the forges; it loads no script but its own
  const CSP = "default-src 'none'; img-src 'self' data: blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' https:; manifest-src 'self'; worker-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
  // the plugins, on the phone: a worker with no network (media/mobile-sandbox.js)
  const SANDBOX = '/app/sandbox.js', SANDBOX_CSP = "default-src 'none'; script-src 'unsafe-eval'; connect-src 'none'; worker-src 'none'";

  // ---- requests ------------------------------------------------------------------------------------------------------
  const body = req => new Promise((resolve, reject) => {
    const parts = []; let size = 0;
    req.on('data', d => { size += d.length; if (size > MAX_BODY) { reject(Object.assign(Error('Too large.'), { status: 413 })); req.destroy(); } else parts.push(d); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch { reject(Object.assign(Error('JSON expected.'), { status: 400 })); } });
    req.on('error', reject);
  });
  function deviceOf(req) {
    const m = /^Bearer ([\w-]{20,100})$/.exec(req.headers.authorization || '');
    const hash = m && sha(m[1]);
    const d = hash && devices().find(x => same(x.hash, hash));
    if (!d) throw Object.assign(Error(t('This phone is not paired.', 'Ce téléphone n’est pas relié.')), { status: 401 });
    return d;
  }
  async function answer(req, res) {
    const url = new URL(req.url, 'http://x');
    const send = (status, type, data, headers = {}) => {
      const zip = data.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && !/image|font|gzip|octet/.test(type);
      res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', ...(zip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}), ...headers });
      res.end(zip ? zlib.gzipSync(data) : data);
    };
    const json = (status, value) => send(status, TYPES['.json'], Buffer.from(JSON.stringify(value)));
    try {
      if (url.pathname.startsWith('/api/')) {
        // a page of another site cannot read us; nor can it send: no cookie, and a JSON body it may not post
        if (req.method === 'POST' && !(url.pathname === '/api/sync/take' ? /^application\/octet-stream/ : /^application\/json/).test(req.headers['content-type'] || '')) throw Object.assign(Error('JSON expected.'), { status: 415 });
        if (url.pathname === '/api/hello' && req.method === 'GET') return json(200, { corral: true, ...(live?.nonce && url.searchParams.get('n') === live.nonce ? { here: true } : {}) });
        if (!deps.isTrusted()) throw Object.assign(Error(t('Trust this workspace in VS Code first.', 'Approuvez d’abord cet espace de travail dans VS Code.')), { status: 503 });
        if (url.pathname === '/api/pair' && req.method === 'POST') return json(200, await pair(await body(req)));
        if (url.pathname === '/api/install' && req.method === 'POST' && !deps.local) return json(200, await finishInstall(await body(req)));
        // the command `corral open`, on the phone itself
        if (url.pathname === '/api/local' && req.method === 'POST' && deps.local) { if (!same(sha(String(req.headers['x-corral-control'] || '')), sha(deps.local.control))) throw wrong(); return json(200, { link: live.address + '/#' + startPairing().code }); }
        if (url.pathname === '/api/local/sync' && req.method === 'POST' && deps.local) { if (!same(sha(String(req.headers['x-corral-control'] || '')), sha(deps.local.control))) throw wrong(); await deps.sync.run(); const x = deps.sync.state(); return json(200, { text: x.error || x.repos.map(r => (r.label || r.name) + ': ' + (r.error || (r.conflicts?.length ? t('to choose', 'à choisir') : 'ok'))).join('\n') }); }
        const device = deviceOf(req);
        if (url.pathname === '/api/open' && req.method === 'POST') {
          const { client } = await body(req);
          if (!/^[\w-]{8,64}$/.test(String(client))) throw Object.assign(Error('client'), { status: 400 });
          await saveDevices(devices().map(d => (d.id === device.id ? { ...d, seen: Date.now() } : d)));
          const s = openSession(device, client); s.at = Date.now();
          return json(200, { session: s.id, name: device.name, offline: device.offline, computer: os.hostname(), version: (await files()).version });
        }
        if (url.pathname === '/api/pack' && req.method === 'GET') {
          if (!device.offline) throw Object.assign(Error(t('Not allowed for this phone.', 'Pas autorisé pour ce téléphone.')), { status: 403 });
          return json(200, await deps.pack());
        }
        if (url.pathname.startsWith('/api/sync/')) return await syncApi(url.pathname.slice(10), req, res, device, json, send);
        const s = sessions.get(url.searchParams.get('session') || '');
        if (!s || s.device !== device.id) throw Object.assign(Error('session'), { status: 410 });
        s.at = Date.now();
        if (url.pathname === '/api/send' && req.method === 'POST') {
          const { messages } = await body(req);
          for (const x of Array.isArray(messages) ? messages.slice(0, 200) : []) void s.receive(String(x.id), x.m);
          return json(200, {});
        }
        if (url.pathname === '/api/poll' && req.method === 'GET') {
          const after = Number(url.searchParams.get('after')) || 0;
          if (!s.take(after).length && !s.closed) await Promise.race([s.wait(WAIT_MS), new Promise(r => res.on('close', r))]);
          if (res.destroyed) return undefined;
          if (s.closed) throw Object.assign(Error('session'), { status: 410 });
          s.at = Date.now();
          return json(200, { messages: s.take(after) });
        }
        throw Object.assign(Error('Not found.'), { status: 404 });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw Object.assign(Error('Method.'), { status: 405 });
      const it = /^\/install\/([A-Z0-9]{20})(\/app\.tgz)?$/.exec(url.pathname);
      if (it && !deps.local) { const p = installOf(it[1]); if (!it[2] && /text\/html/.test(req.headers.accept || '')) { const [html, headers] = installPage(p); return send(200, TYPES['.html'], Buffer.from(html), headers); } const { appArchive, installScript } = require('./apppack.cjs'); return it[2] ? send(200, 'application/gzip', await appArchive(deps.root)) : send(200, 'text/plain; charset=utf-8', Buffer.from(installScript({ address: live.address, code: p.code, ca: p.ca, pin: p.pin }))); }
      const f = await files();
      if (url.pathname === '/') return send(200, TYPES['.html'], Buffer.from(page(f.version)), { 'Content-Security-Policy': CSP });
      if (url.pathname === '/manifest.webmanifest') return send(200, TYPES['.webmanifest'], Buffer.from(manifest()));
      const data = f.map.get(url.pathname);
      if (!data) throw Object.assign(Error('Not found.'), { status: 404 });
      if (!f.zipped.has(url.pathname)) f.zipped.set(url.pathname, zlib.gzipSync(data));
      const fixed = url.searchParams.get('v') === f.version;
      const headers = { ...(fixed ? { 'Cache-Control': 'public, max-age=31536000, immutable' } : {}), ...(url.pathname === SANDBOX ? { 'Content-Security-Policy': SANDBOX_CSP } : {}) };
      const zip = /\bgzip\b/.test(req.headers['accept-encoding'] || '') && !/\.(png|woff)$/.test(url.pathname);
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(url.pathname)], 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', ...headers, ...(zip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}) });
      return res.end(zip ? f.zipped.get(url.pathname) : data);
    } catch (e) {
      if (res.headersSent) return res.destroy();
      return json(e.status || 500, { error: e.status ? e.message : t('Corral could not answer: ', 'Corral n’a pas pu répondre : ') + e.message });
    }
  }

  /** The synchronization, for a phone that holds the workspace (core/link.cjs is its other end). */
  async function syncApi(what, req, res, device, json, send) {
    if (!device.workspace || !deps.sync) throw Object.assign(Error(t('Not allowed for this phone.', 'Pas autorisé pour ce téléphone.')), { status: 403 });
    const { readPack, writePack } = require('./link.cjs'), serve = deps.sync.serve, get = req.method === 'GET';
    void saveDevices(devices().map(d => (d.id === device.id ? { ...d, seen: Date.now() } : d)));
    if (what === 'list' && get) return json(200, await serve.list());
    if (what === 'files') return get ? json(200, await serve.files()) : json(200, (await serve.putFiles(await body(req))) || {});
    if (what === 'vault' && get) return send(200, 'application/octet-stream', await serve.vault());
    if (what === 'app' && get) return send(200, 'application/gzip', await require('./apppack.cjs').appArchive(deps.root));
    if (what === 'pack' && !get) {
      const { repo, have, all } = await body(req), p = await serve.pack(String(repo), Array.isArray(have) ? have.map(String) : [], !!all);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      try { await require('node:stream/promises').pipeline(writePack({ refs: p.refs, have: p.have, main: p.main }, p.file), res); } catch { res.destroy(); } finally { if (p.file) await fs.rm(path.dirname(p.file), { recursive: true, force: true }); }
      return undefined;
    }
    if (what === 'take' && !get) {
      req.setTimeout?.(0);
      const p = await readPack(req); try { return json(200, await serve.take(String(p.value.repo), { id: String(p.value.id), name: String(p.value.name) }, { refs: p.value.refs, file: p.file })); } finally { await p.done(); }
    }
    throw Object.assign(Error('Not found.'), { status: 404 });
  }

  // ---- on and off ----------------------------------------------------------------------------------------------------
  const listen = (srv, port, host) => new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(port, host, () => { srv.off('error', reject); resolve(srv.address().port); }); });
  async function certificate(ips) {
    const kept = await deps.secrets.get(CERT).then(x => x && JSON.parse(x)).catch(() => null);
    if (kept && kept.until > Date.now() + 30 * 86400000 && ips.every(ip => kept.ips.includes(ip))) return kept;
    const fresh = { ...require('./selfcert.cjs').selfSigned([...new Set([...ips, ...(kept?.ips || [])])].slice(0, 12), { name: 'Corral ' + os.hostname().replace(/[^\w.-]/g, '').slice(0, 40) }), until: Date.now() + 790 * 86400000 };
    await deps.secrets.store(CERT, JSON.stringify(fresh));
    return fresh;
  }
  /**
   * The same port in http: an address typed without https:// gets the way to it instead of an empty answer. Nothing else
   * is served there. Also tells when another device has got through: before that, the firewall is the first suspect.
   */
  function door(srv) {
    const plain = http.createServer((req, res) => { req.resume(); res.writeHead(302, { Location: live?.address ? live.address + '/' : '/', 'Cache-Control': 'no-store', Connection: 'close' }); res.end(); });
    plain.headersTimeout = 5000; plain.on('clientError', (_e, socket) => socket.destroy());
    const open = new Set();
    const net = require('node:net').createServer(socket => {
      const from = String(socket.remoteAddress || '').replace(/^::ffff:/, '');
      if (live && !live.reached && !/^(127\.|::1)/.test(from) && !live.addresses.includes(from)) { live.reached = Date.now(); deps.changed?.(); }
      open.add(socket); socket.on('close', () => open.delete(socket)); socket.on('error', () => socket.destroy()); socket.setTimeout(20000, () => socket.destroy());
      socket.once('data', first => { socket.pause(); socket.setTimeout(0); socket.removeAllListeners('timeout'); socket.unshift(first); (first[0] === 22 ? srv : plain).emit('connection', socket); process.nextTick(() => socket.resume()); });
    });
    // these two do not listen themselves: told that they do, they keep watch over slow requests; closed with the door
    for (const s of [srv, plain]) { s.emit('listening'); net.on('close', () => { try { s.close(() => undefined); } catch { /* not running */ } }); }
    net.closeAllConnections = () => { for (const s of open) s.destroy(); };
    return net;
  }
  /** What keeps a phone of the same Wi-Fi away, and what Corral can do about it. */
  async function openFirewall() {
    if (process.platform !== 'win32' || live?.via !== 'wifi') throw Error(t('Turn "Same Wi-Fi" on first.', 'Activez d’abord « Même Wi-Fi ».'));
    const r = await deps.exec('powershell.exe', windowsRule(process.execPath, live.port).args, { timeout: 180000 });
    if (r.code !== 0) throw Error(t('The firewall was not changed: Windows refused, or the agreement was not given.', 'Le pare-feu n’a pas été modifié : Windows a refusé, ou l’accord n’a pas été donné.'));
    live.firewall = true;
  }
  async function tailscale(...args) {
    const r = await deps.exec(ways.program('tailscale'), args);
    if (r.code === 127) throw Error(t('Tailscale is not installed on this computer (https://tailscale.com/download). Install it here and on the phone, with the same account.', 'Tailscale n’est pas installé sur cet ordinateur (https://tailscale.com/download). Installez-le ici et sur le téléphone, avec le même compte.'));
    if (r.code !== 0) throw Error('Tailscale: ' + (r.stderr || r.stdout || '').trim().split('\n').slice(0, 4).join(' ').slice(0, 400));
    return r.stdout || '';
  }
  /** `serve` gives an address, and waits, as long as HTTPS is not turned on for the account. */
  async function serveTailscale(target) {
    const r = await ways.serve(['serve', '--bg', '--https=' + TS_PORT, target]);
    if (r.link) { consent = r.link; throw Error(t('Tailscale: HTTPS is not turned on for your account yet. One click in its console is enough.', 'Tailscale : HTTPS n’est pas encore activé pour votre compte. Un clic dans sa console suffit.')); }
    if (r.code !== 0) throw Error('Tailscale: ' + r.text.trim().split('\n').slice(0, 4).join(' ').slice(0, 400) + (/access denied|operator/i.test(r.text) ? ' → sudo tailscale set --operator=$USER' : ''));
  }
  /** Does the address lead here? Asked from this computer, a few times: a certificate or a DNS entry just made takes a while. */
  async function checkAddress(l) {
    for (let i = 0; i < 8 && live === l; i++) {
      const ok = await fetch(l.address + '/api/hello?n=' + l.nonce, { signal: AbortSignal.timeout(10000), redirect: 'error' }).then(r => r.json()).then(j => !!j.here).catch(() => false);
      if (live !== l) return;
      if (ok || i === 7) { l.check = ok ? 'ok' : 'no'; deps.changed?.(); return; }
      await new Promise(r => { setTimeout(r, 6000).unref?.(); });
    }
  }

  // ---- set up by itself ------------------------------------------------------------------------------------------------
  async function look(way, host) {
    if (way === 'tailscale') { const s = await ways.tailscale(); return { steps: [['install', s.installed], ['connect', s.state === 'Running'], ['on', live?.via === way]], phones: s.phones, waits: s.state === 'NeedsMachineAuth' }; }
    const s = await ways.cloudflare(config().tunnel, host); return { steps: [['install', s.installed], ['sign', s.signed || s.ready], ['tunnel', s.ready], ['on', live?.via === way]] };
  }
  const endSetup = error => { if (!setup) return; clearInterval(setup.timer); ways.cancel(); setup = error ? { ...setup, running: false, busy: false, error } : null; deps.changed?.(); };
  /** The next step, as soon as the one before is done; each is started once. */
  async function advance() {
    const s = setup; if (!s?.running || s.busy) return; s.busy = true;
    const mine = () => setup === s && s.running;
    try {
      if (Date.now() > s.until) return endSetup(t('Stopped after 20 minutes. Start again: what is done stays done.', 'Arrêté après 20 minutes. Relancez : ce qui est fait reste fait.'));
      const seen = await look(s.way, s.host); if (!mine()) return;
      Object.assign(s, seen); const next = seen.steps.find(x => !x[1])?.[0];
      if (!next) return endSetup();
      const fresh = next !== s.step; if (fresh) { s.step = next; s.link = ''; s.at = Date.now(); deps.changed?.(); }
      const link = url => { if (mine()) { s.link = url; deps.changed?.(); } }, ended = what => r => { if (mine() && s.step === next && r.code !== 0) endSetup(what + ': ' + (r.text.trim().split('\n').slice(-3).join(' ').slice(0, 400) || r.code)); };
      if (next === 'install' && fresh) { const i = ways.installer(s.way); if (i.command) deps.typeInTerminal(s.way === 'tailscale' ? 'Tailscale' : 'Cloudflare', i.command); else deps.openUrl(i.page); s.link = i.page; }
      if (next === 'connect' && fresh) { if (ways.platform === 'linux') deps.typeInTerminal('Tailscale', 'sudo tailscale up --operator=$USER'); else void ways.connect(url => { link(url); deps.openUrl(url); }).then(ended('Tailscale')); }
      if (next === 'sign' && fresh) void ways.signIn(link).then(ended('Cloudflare')); // it opens the browser itself
      if (next === 'tunnel') { const made = await ways.createTunnel(s.host); await deps.state.update(KEY, { ...config(), tunnel: made }); }
      if (next === 'on' && (fresh || Date.now() - s.at > 10000)) {
        s.at = Date.now(); await deps.state.update(KEY, { ...config(), enabled: true, via: s.way }); await apply(); if (!mine()) return;
        if (live) { endSetup(); if (!devices().length) startPairing(); return; }
        if (!consent) return endSetup(problem);
        if (!s.link) deps.openUrl(consent); s.link = consent;
      }
      deps.changed?.();
    } catch (e) { if (mine()) endSetup(e.message); } finally { s.busy = false; }
  }
  function startSetup(way, host) {
    if (!['tailscale', 'cloudflare'].includes(way)) throw Error(String(way));
    host = String(host || '').trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/$/, '');
    if (way === 'cloudflare' && !HOST.test(host)) throw Error(t('A name in your domain is expected, for example corral.example.com.', 'Un nom de votre domaine est attendu, par exemple corral.exemple.fr.'));
    endSetup(); setup = { way, host, running: true, steps: [], step: '', link: '', error: '', until: Date.now() + 20 * 60000 };
    setup.timer = setInterval(() => void advance(), 3000); setup.timer.unref?.(); return advance();
  }
  async function start() {
    const c = config();
    problem = ''; consent = '';
    if (!['tailscale', 'cloudflare', 'address', 'wifi', ...(deps.local ? ['local'] : [])].includes(c.via)) throw Error(t('Choose how the phone reaches this computer.', 'Choisissez comment le téléphone rejoint cet ordinateur.'));
    if (c.via === 'cloudflare' && !c.tunnel?.id) throw Error(t('The tunnel is not made yet.', 'Le tunnel n’est pas encore créé.'));
    if (c.via === 'address' && !/^https:\/\/[a-z0-9.-]+(:\d+)?\/?$/i.test(c.address)) throw Error(t('An address in https:// is expected, without a path.', 'Une adresse en https:// est attendue, sans chemin.'));
    const ips = c.via === 'wifi' ? localAddresses(await routeAddress()) : [];
    if (c.via === 'wifi' && !ips.length) throw Error(t('This computer is on no local network.', 'Cet ordinateur n’est sur aucun réseau local.'));
    const web = c.via === 'wifi' ? https.createServer(await certificate(ips).then(({ cert, key }) => ({ cert, key })), answer) : http.createServer(answer);
    web.keepAliveTimeout = 65000; web.headersTimeout = 20000; web.requestTimeout = 30 * 60000; // a repository takes its time
    web.on('clientError', (_e, socket) => socket.destroy()); web.on('tlsClientError', (_e, socket) => socket.destroy());
    const srv = c.via === 'wifi' ? door(web) : web;
    const port = await listen(srv, c.port, c.via === 'wifi' ? '0.0.0.0' : '127.0.0.1').catch(e => { throw e.code === 'EADDRINUSE' ? Error(t('Port ', 'Le port ') + c.port + t(' is taken: Corral is already open for the phone in another window of VS Code, or change the port.', ' est pris : Corral est déjà ouvert pour le téléphone dans une autre fenêtre de VS Code, ou changez de port.')) : e; });
    server = srv;
    try {
      let address = c.address.replace(/\/$/, '');
      if (c.via === 'local') address = 'http://127.0.0.1:' + port;
      if (c.via === 'wifi') address = 'https://' + (ips.includes(c.lan) ? c.lan : ips[0]) + ':' + port;
      if (c.via === 'tailscale') {
        const name = JSON.parse(await tailscale('status', '--json')).Self?.DNSName?.replace(/\.$/, '');
        if (!name) throw Error(t('Tailscale is not connected.', 'Tailscale n’est pas connecté.'));
        // what someone else put on this port is not ours to replace
        const served = JSON.parse((await tailscale('serve', 'status', '--json')) || '{}').Web?.[name + ':' + TS_PORT]?.Handlers || {};
        const ours = 'http://127.0.0.1:' + port;
        if (Object.values(served).some(h => h.Proxy !== ours)) throw Error('Tailscale: ' + t('port ', 'le port ') + TS_PORT + t(' already serves something else.', ' sert déjà autre chose.'));
        await serveTailscale(ours);
        address = 'https://' + name + ':' + TS_PORT;
      }
      if (c.via === 'cloudflare') {
        tunnel = await ways.runTunnel(c.tunnel, port, why => { problem = t('The tunnel stopped; it starts again in a moment. ', 'Le tunnel s’est arrêté ; il redémarre dans un instant. ') + why; deps.changed?.(); setTimeout(() => { if (config().enabled && config().via === 'cloudflare') void apply(); }, 15000).unref?.(); });
        address = 'https://' + c.tunnel.host;
      }
      live = { via: c.via, address, port, addresses: ips, nonce: crypto.randomBytes(12).toString('hex') };
      if (['tailscale', 'cloudflare', 'address'].includes(c.via) && !deps.noCheck) { live.check = 'wait'; void checkAddress(live); }
    } catch (e) { await stop(); throw e; }
  }
  async function stop() {
    const was = live, srv = server;
    server = null; live = null; pairing = null; tunnel?.stop(); tunnel = null;
    for (const s of [...sessions.values()]) close(s);
    if (was?.via === 'tailscale') await tailscale('serve', '--https=' + TS_PORT, 'off').catch(() => undefined);
    if (srv) { srv.closeAllConnections?.(); await new Promise(r => srv.close(r)); }
  }
  /** Follows the setting: started, stopped or started again. The problem, if any, is kept for the screen. */
  function apply() {
    starting = (starting || Promise.resolve()).then(async () => {
      await stop();
      problem = '';
      if (config().enabled) await start().catch(e => { problem = e.message; });
      deps.changed?.();
    });
    return starting;
  }

  function state() {
    const c = config();
    const link = live && pairing && pairing.until > Date.now() ? live.address + '/#' + pairing.code : '';
    return {
      type: 'mobile:state', enabled: c.enabled, via: c.via, address: c.address, port: c.port, live: live && { via: live.via, address: live.address, port: live.port, check: live.check || '', ...(live.via === 'wifi' ? { addresses: live.addresses, reached: live.reached || 0, firewall: !!live.firewall, system: inWsl() ? 'wsl' : process.platform } : {}) }, problem, consent, host: c.tunnel?.host || '',
      setup: setup && { way: setup.way, host: setup.host, running: !!setup.running, steps: setup.steps, step: setup.step, link: setup.link, error: setup.error, phones: setup.phones || [], waits: !!setup.waits },
      pairing: link ? { code: pairing.code.slice(0, 5) + '-' + pairing.code.slice(5), until: pairing.until, link, qr: require('./qr.cjs').svgPath(link), waiting: !!pairing.busy } : null,
      devices: devices().map(d => ({ id: d.id, name: d.name, offline: d.offline, workspace: !!d.workspace, created: d.created, seen: d.seen, online: [...sessions.values()].some(s => s.device === d.id && Date.now() - s.at < 60000) })),
    };
  }
  /** The messages of the Phone screen. Only from the computer: a phone cannot let another one in, nor widen its own rights. */
  async function handle(view, m) {
    if (view.remote && m.type === 'mobile:install') return view.postMessage({ type: 'mobile:command', ...(await startInstall(devices().find(d => d.id === view.remote.device)?.name || t('Phone', 'Téléphone'))) });
    if (view.remote) { if (m.type !== 'mobile:state') throw Error(t('This is set on the computer.', 'Ceci se règle sur l’ordinateur.')); return view.postMessage({ ...state(), pairing: null, setup: null, consent: '', self: view.remote.device }); }
    if (m.type === 'mobile:setup') { await startSetup(String(m.way), m.host); return view.postMessage(state()); }
    if (m.type === 'mobile:setup:stop') endSetup();
    if (m.type === 'mobile:look' && !setup?.running && ['tailscale', 'cloudflare'].includes(m.way)) { const s = await look(m.way, String(m.host || config().tunnel?.host || '')); if (!setup?.running) setup = { way: m.way, host: '', step: '', link: '', error: '', ...s }; }
    if (m.type === 'mobile:proxy') { if (!HOST.test(String(m.host))) throw Error(t('Type the address first, for example https://corral.example.com.', 'Tapez d’abord l’adresse, par exemple https://corral.exemple.fr.')); return view.postMessage({ type: 'mobile:proxy', ...ways.proxyExamples(String(m.host).toLowerCase(), config().port) }); }
    if (m.type === 'mobile:on') { endSetup(); await deps.state.update(KEY, { ...config(), enabled: true, via: String(m.via || ''), address: String(m.address || '').trim(), port: Number(m.port) > 1023 && Number(m.port) < 65536 ? Number(m.port) : PORT }); await apply(); if (live && !devices().length) startPairing(); }
    if (m.type === 'mobile:off') { endSetup(); await deps.state.update(KEY, { ...config(), enabled: false }); await apply(); }
    if (m.type === 'mobile:pair') startPairing();
    if (m.type === 'mobile:lan' && live?.via === 'wifi' && live.addresses.includes(m.ip)) { await deps.state.update(KEY, { ...config(), lan: m.ip }); live.address = 'https://' + m.ip + ':' + live.port; install = null; }
    if (m.type === 'mobile:firewall') await openFirewall();
    if (m.type === 'mobile:install') return view.postMessage({ type: 'mobile:command', ...(await startInstall(t('an Android phone', 'un téléphone Android'))) });
    if (m.type === 'mobile:unpair') { await saveDevices(devices().filter(d => d.id !== m.id)); for (const s of [...sessions.values()]) if (s.device === m.id) close(s); }
    if (m.type === 'mobile:offline') await saveDevices(devices().map(d => (d.id === m.id ? { ...d, offline: !!m.on } : d)));
    deps.changed?.();
    return view.postMessage(state());
  }
  const everyone = m => { for (const s of sessions.values()) s.tell(m); };
  return { apply, stop, handle, everyone, live: () => live, problem: () => problem, state, config, online: () => sessions.size, dispose() { clearInterval(sweep); endSetup(); return stop(); }, _test: { pair, startPairing, sessions, files } };
}
module.exports = { createMobile };
