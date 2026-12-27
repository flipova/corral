'use strict';
/** Corral itself in an archive (tar, gzip), for the phone that installs it from this computer: the same version, no download elsewhere. */
const fs = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const { promisify } = require('node:util');

const LEFT_OUT = new Set(['.git', '.github', '.vscode', '.corral', 'node_modules', 'test', 'website', 'documentation', 'scripts', 'ci', 'media/screens', 'media/walkthrough']);
function header(name, size, mode) {
  const b = Buffer.alloc(512); let prefix = '';
  if (Buffer.byteLength(name) > 100) { const cut = name.indexOf('/', name.length - 100); prefix = name.slice(0, cut); name = name.slice(cut + 1); if (cut < 0 || Buffer.byteLength(name) > 100 || Buffer.byteLength(prefix) > 155) throw Error('Path too long: ' + name); }
  b.write(name, 0); b.write(mode.toString(8).padStart(7, '0') + '\0', 100); b.write('0000000\0', 108); b.write('0000000\0', 116); b.write(size.toString(8).padStart(11, '0') + '\0', 124); b.write('00000000000\0', 136);
  b.write('        ', 148); b.write('0', 156); b.write('ustar\0' + '00', 257); b.write(prefix, 345);
  b.write(b.reduce((a, x) => a + x, 0).toString(8).padStart(6, '0') + '\0 ', 148); return b;
}
async function appArchive(root) {
  const parts = [];
  const walk = async dir => {
    for (const e of (await fs.readdir(path.join(root, dir), { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const f = dir ? dir + '/' + e.name : e.name;
      if (LEFT_OUT.has(f) || /\.(vsix|log)$/.test(f)) continue;
      if (e.isDirectory()) await walk(f);
      else if (e.isFile()) { const data = await fs.readFile(path.join(root, f)); parts.push(header(f, data.length, 0o644), data, Buffer.alloc((512 - (data.length % 512)) % 512)); }
    }
  };
  await walk('');
  return promisify(zlib.gzip)(Buffer.concat([...parts, Buffer.alloc(1024)]));
}

/** The installer of the phone (Termux). `ca`: the certificate of the computer, same Wi-Fi. */
function installScript({ address, code, ca = '', pin = '' }) {
  const q = x => "'" + String(x).replace(/'/g, "'\\''") + "'";
  return `#!/bin/sh
# Installs Corral on this phone, from the computer it was opened on.
set -eu
main() {
  address=${q(address)}
  code=${q(code)}
  if [ -z "\${PREFIX:-}" ] || ! command -v pkg >/dev/null 2>&1; then
    [ "\${CORRAL_ANYWHERE:-}" = 1 ] || { echo "Termux (Android) is needed: https://f-droid.org/packages/com.termux/"; exit 1; }
  else
    echo "Corral: programs (Node.js, git, GitHub CLI)..."
    pkg install -y nodejs git gh curl tar util-linux </dev/null >/dev/null
    # programs older than the ones just installed: everything is brought up to date
    node --version >/dev/null 2>&1 || pkg upgrade -y -o Dpkg::Options::=--force-confold </dev/null >/dev/null
  fi
  home="\${CORRAL_HOME:-$HOME/.corral/phone}"
  bin="\${PREFIX:-$HOME/.local}/bin"
  mkdir -p "$home/new" "$bin"; chmod 700 "$home"
  echo "Corral: the program..."
  curl -fsS${ca ? 'k --pinnedpubkey ' + q(pin) : ''} "$address/install/$code/app.tgz" -o "$home/app.tgz"
  rm -rf "$home/new"; mkdir -p "$home/new"; tar -xzf "$home/app.tgz" -C "$home/new"; rm -f "$home/app.tgz"
  rm -rf "$home/app"; mv "$home/new" "$home/app"
  sh_path="$(command -v sh)"; node_path="$(command -v node)"
  printf '#!%s\\nexport CORRAL_HOME="\${CORRAL_HOME:-%s}"\\nexec "%s" "$CORRAL_HOME/app/standalone/corral.cjs" "$@"\\n' "$sh_path" "$home" "$node_path" > "$bin/corral"
  chmod 755 "$bin/corral"
  # with the Termux:Boot app, Corral starts with the phone
  if [ -n "\${PREFIX:-}" ]; then
    mkdir -p "$HOME/.termux/boot"
    printf '#!%s\\ntermux-wake-lock\\n"%s/corral" start\\n' "$sh_path" "$bin" > "$HOME/.termux/boot/corral"; chmod 755 "$HOME/.termux/boot/corral"
  fi
${ca ? `  cat > "$home/computer.pem" <<'PEM'\n${ca.trim()}\nPEM\n` : ''}  "$bin/corral" link "$address" "$code"${ca ? ' "$home/computer.pem"' : ''}
  "$bin/corral" open
}
main
`;
}
module.exports = { appArchive, installScript };
