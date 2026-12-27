'use strict';
/* A plugin on the phone, with the computer off: a worker of its own, ended with the command. It has no network (its
 * Content-Security-Policy: connect-src 'none') and no storage (removed below, before any code of the plugin): it only
 * reaches Corral through the port it is given, as its process does on the computer, and core/plugin-runner.cjs is the
 * same. What needs a computer (programs, files) says so. */
for (const name of ['indexedDB', 'caches', 'fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'WebTransport', 'EventSource', 'BroadcastChannel', 'Worker', 'importScripts', 'navigator', 'cookieStore']) {
  for (let o = self; o; o = Object.getPrototypeOf(o)) delete o[name];
  if (name in self) throw Error('sandbox: ' + name);
}
addEventListener('message', e => {
  const { runner, files, main, plugin, command, args, version } = e.data;
  const port = e.ports[0];
  const away = name => { throw new Error('NEEDS_COMPUTER ' + name); };
  // loading a module of Node is allowed (many plugins do it at the top), using it is what fails
  const absent = name => new Proxy(function () {}, { get: (_t, k) => (k === 'then' || typeof k === 'symbol' ? undefined : absent(name + '.' + String(k))), apply: () => away(name), construct: () => away(name) });
  const join = (...parts) => { const out = []; for (const p of parts.join('/').split('/')) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p); } return (parts[0]?.startsWith('/') ? '/' : '') + out.join('/'); };
  const nodePath = { join, resolve: (...p) => join('/', ...p), basename: (p, x = '') => { const b = String(p).split('/').pop(); return x && b.endsWith(x) ? b.slice(0, -x.length) : b; }, dirname: p => String(p).split('/').slice(0, -1).join('/') || '.', extname: p => /\.[^./]+$/.exec(String(p))?.[0] || '', sep: '/' };
  const builtin = { path: nodePath, os: { release: () => 'phone', homedir: () => '/', hostname: () => 'phone', platform: () => 'phone', EOL: '\n' } };
  let receive = null;
  const process = { platform: 'phone', arch: '', env: {}, versions: {}, cwd: () => '/', on: (_e, fn) => { receive = fn; }, send: m => port.postMessage(m) };
  const loaded = {};
  const load = (file, code) => {
    if (loaded[file]) return loaded[file].exports;
    if (file.endsWith('.json')) return JSON.parse(code ?? files[file]);
    const module = loaded[file] = { exports: {} };
    const dir = nodePath.dirname(file);
    const require = id => {
      const name = id.replace(/^node:/, '');
      if (!id.startsWith('.') && !(id in files)) return builtin[name] || absent(name);
      const at = id in files ? id : join(dir === '.' ? '' : dir, id);
      if (at === 'package.json' || id === '../package.json') return { version };
      const found = [at, at + '.cjs', at + '.js', at + '.json', at + '/index.cjs', at + '/index.js'].find(f => f in files);
      return found ? load(found) : absent(id);
    };
    new Function('require', 'module', 'exports', 'process', 'global', '__dirname', '__filename', code ?? files[file])(require, module, module.exports, process, globalThis, dir, file);
    return module.exports;
  };
  port.onmessage = m => receive?.(m.data);
  try { load('core/plugin-runner.cjs', runner); receive({ type: 'run', plugin, main, command, args }); } catch (err) { port.postMessage({ type: 'error', message: err.message }); }
}, { once: true });
