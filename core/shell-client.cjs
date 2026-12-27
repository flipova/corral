'use strict';
/**
 * `corral …` typed in a terminal of VS Code: hands the words to the extension of that window (core/shell.cjs), prints
 * what it answers and ends with its result. Copied beside the command `corral`, so it depends on nothing.
 */
const fs = require('node:fs'), net = require('node:net');
const fr = /^fr/i.test(process.env.CORRAL_LANG || process.env.LANG || '');
const t = (en, text) => (fr ? text : en);
const TONES = { ok: 32, bad: 31, warn: 33, info: 36, dim: 90, head: 1 };
const color = process.stdout.isTTY && !process.env.NO_COLOR;
const end = (code, text) => { if (text) process.stderr.write(text + '\n'); process.exitCode = code; };
const away = () => end(1, t('Corral does not answer: this terminal belongs to a VS Code window that is closed, or where Corral is off. Open a new terminal in VS Code.', 'Corral ne répond pas : ce terminal dépend d’une fenêtre VS Code fermée, ou dans laquelle Corral est désactivé. Ouvrez un nouveau terminal dans VS Code.'));

let session;
try { session = JSON.parse(fs.readFileSync(process.env.CORRAL_SESSION, 'utf8')); } catch { /* said below */ }
if (!session?.address) away();
else {
  const socket = net.connect(session.address);
  let rest = '', code = null;
  socket.setEncoding('utf8');
  socket.on('connect', () => socket.write(JSON.stringify({ token: session.token, cwd: process.cwd(), args: process.argv.slice(2) }) + '\n'));
  socket.on('data', data => {
    const lines = (rest + data).split('\n'); rest = lines.pop();
    for (const l of lines) {
      const m = JSON.parse(l);
      if (typeof m.exit === 'number') { code = m.exit; socket.end(); continue; }
      const tone = color && TONES[m.tone];
      process.stdout.write((tone ? '\x1b[' + tone + 'm' + m.text + '\x1b[0m' : m.text) + '\n');
    }
  });
  socket.on('error', () => { if (code === null) { code = 1; away(); } });
  socket.on('close', () => { if (code === null) away(); else process.exitCode = code; });
  // Ctrl+C: closing the line cancels the command
  process.on('SIGINT', () => { socket.destroy(); process.exit(130); });
}
