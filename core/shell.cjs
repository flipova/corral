'use strict';
/**
 * The command `corral` in the terminals of VS Code (PowerShell, cmd, bash, zsh, fish…): the same commands as the Corral
 * terminal, run by the extension of the window the terminal belongs to.
 *
 *   bin/corral, bin/corral.cmd   written in the storage of the extension, added to PATH for the terminals of VS Code only
 *   core/shell-client.cjs        what they start, with the Node of VS Code: nothing to install
 *   a private socket             (named pipe on Windows) per window, with a token in a file only this account can read
 *
 * `run(args, { out, cwd, token })` answers true or false; `token` is cancelled when the terminal lets go (Ctrl+C).
 */
const fs = require('node:fs'), net = require('node:net'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const LIMIT = 1024 * 1024;

const SH = `#!/bin/sh
# corral, for the terminals of VS Code (written by the extension)
unset NODE_OPTIONS NODE_REPL_EXTERNAL_MODULE
ELECTRON_RUN_AS_NODE=1 exec "\${CORRAL_NODE:-node}" "$(dirname "$0")/corral.cjs" "$@"
`;
const CMD = ['@echo off', 'setlocal', 'set "NODE_OPTIONS="', 'set "NODE_REPL_EXTERNAL_MODULE="', 'set "ELECTRON_RUN_AS_NODE=1"', 'if not defined CORRAL_NODE set "CORRAL_NODE=node"', '"%CORRAL_NODE%" "%~dp0corral.cjs" %*', 'exit /b %ERRORLEVEL%', ''].join('\r\n');

function writeCommands(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const put = (name, text, mode) => {
    const file = path.join(dir, name);
    // the same for every window: written only when it changes, and never seen half written
    try { if (fs.readFileSync(file, 'utf8') === text) return; } catch { /* first time */ }
    const next = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(next, text, { mode }); fs.renameSync(next, file);
  };
  put('corral.cjs', fs.readFileSync(path.join(__dirname, 'shell-client.cjs'), 'utf8'), 0o644);
  put('corral', SH, 0o755);
  put('corral.cmd', CMD, 0o644);
}

/** { env: what a terminal needs, bin, dispose }. `storage`: the folder of the extension; `name`: what tells this workspace from another. */
function createShell({ storage, name, language = 'en', run, platform = process.platform, node = process.execPath }) {
  const bin = path.join(storage, 'bin'), sessions = path.join(storage, 'sessions');
  writeCommands(bin);
  fs.mkdirSync(sessions, { recursive: true, mode: 0o700 });
  // the same file for the same workspace: a terminal kept through a reload of the window finds the new address
  const file = path.join(sessions, crypto.createHash('sha256').update(name).digest('hex').slice(0, 16) + '.json');
  const token = crypto.randomBytes(24).toString('hex'), id = crypto.randomBytes(6).toString('hex');
  const folder = platform === 'win32' ? '' : fs.mkdtempSync(path.join(os.tmpdir(), 'corral-')); // 0700
  const address = folder ? path.join(folder, 's') : '\\\\.\\pipe\\corral-' + id;

  const open = new Set();
  const server = net.createServer(socket => {
    let text = '', started = false;
    const cancel = { isCancellationRequested: false, listeners: new Set(), onCancellationRequested(f) { this.listeners.add(f); return { dispose: () => this.listeners.delete(f) }; } };
    const send = m => { if (!socket.destroyed) socket.write(JSON.stringify(m) + '\n'); };
    open.add(socket);
    socket.setEncoding('utf8');
    socket.on('error', () => undefined);
    socket.on('close', () => { open.delete(socket); cancel.isCancellationRequested = true; for (const f of cancel.listeners) f(); });
    socket.on('data', async data => {
      if (started) return;
      text += data;
      if (text.length > LIMIT) return socket.destroy();
      if (!text.includes('\n')) return;
      started = true;
      let m; try { m = JSON.parse(text.slice(0, text.indexOf('\n'))); } catch { return socket.destroy(); }
      const given = Buffer.from(String(m.token || '')), wanted = Buffer.from(token);
      if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted) || !Array.isArray(m.args)) return socket.destroy();
      let ok = false;
      try { ok = await run(m.args.map(String), { cwd: String(m.cwd || ''), token: cancel, out: (line, tone) => send({ text: String(line), tone }) }); }
      catch (e) { send({ text: e.message, tone: 'bad' }); }
      send({ exit: ok ? 0 : 1 });
      socket.end();
    });
  });
  server.on('error', () => undefined);
  const ready = new Promise(done => server.listen(address, () => { try { fs.writeFileSync(file, JSON.stringify({ address, token }), { mode: 0o600 }); } catch { /* the client says it */ } done(); }));
  return {
    bin, ready,
    env: { CORRAL_NODE: node, CORRAL_SESSION: file, CORRAL_LANG: language },
    dispose() {
      for (const s of open) s.destroy();
      server.close();
      try { if (JSON.parse(fs.readFileSync(file, 'utf8')).token === token) fs.rmSync(file); } catch { /* another window took it */ }
      if (folder) fs.rmSync(folder, { recursive: true, force: true });
    },
  };
}

module.exports = { createShell, writeCommands };
