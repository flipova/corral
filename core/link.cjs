'use strict';
/**
 * The phone's side of the direct synchronization: requests to the Corral of the computer (core/mobile.cjs), with the
 * token given when this phone was set up. `ca`: the certificate of the computer on the same Wi-Fi, the only one then
 * accepted. A pack travels as: 4 bytes (length of the JSON), the JSON, the bundle.
 */
const https = require('node:https');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');

const head = value => { const j = Buffer.from(JSON.stringify(value)), n = Buffer.alloc(4); n.writeUInt32BE(j.length); return Buffer.concat([n, j]); };
/** Reads the JSON at the start of a stream, the rest goes to a file: { value, file }. */
async function readPack(stream, { max = 4 * 1024 * 1024 * 1024 } = {}) {
  let buffer = Buffer.alloc(0), value = null, out = null, size = 0; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-pack-')), file = path.join(dir, 'repo.bundle');
  const done = () => fs.promises.rm(dir, { recursive: true, force: true });
  try {
    for await (const chunk of stream) {
      size += chunk.length; if (size > max) throw Error('Too large.');
      let rest = chunk;
      if (!value) {
        buffer = Buffer.concat([buffer, chunk]); if (buffer.length < 4) continue;
        const n = buffer.readUInt32BE(0); if (n > 32 * 1024 * 1024) throw Error('pack'); if (buffer.length < 4 + n) continue;
        value = JSON.parse(buffer.subarray(4, 4 + n).toString('utf8')); rest = buffer.subarray(4 + n);
      }
      if (rest.length) { out ||= fs.createWriteStream(file); if (!out.write(rest)) await new Promise(r => out.once('drain', r)); }
    }
    if (out) await new Promise((ok, no) => { out.on('error', no); out.end(ok); });
    if (!value) throw Error('pack');
    return { value, file: out ? file : '', done };
  } catch (e) { out?.destroy(); await done(); throw e; }
}
async function* writePack(value, file) { yield head(value); if (file) yield* fs.createReadStream(file); }

/** saved: { address, token, ca, name }; kept by the secrets. t(en, fr) */
function createLink({ saved, t }) {
  function call(route, { method = 'GET', body, type = 'application/json', timeout = 15000 } = {}) {
    const s = saved(); const url = new URL(s.address + route), lib = url.protocol === 'https:' ? https : http;
    if (url.protocol !== 'https:' && url.hostname !== '127.0.0.1') return Promise.reject(Error('https'));
    return new Promise((resolve, reject) => {
      const away = () => reject(Object.assign(Error(t('The computer does not answer: Corral must be open in VS Code, and its phone access on.', 'L’ordinateur ne répond pas : Corral doit être ouvert dans VS Code, avec l’accès du téléphone activé.')), { offline: true }));
      const req = lib.request(url, { method, headers: { Authorization: 'Bearer ' + s.token, ...(body ? { 'Content-Type': type } : {}) }, ...(s.ca ? { ca: s.ca } : {}) }, res => {
        clearTimeout(timer); res.setTimeout(120000, () => req.destroy());
        if (res.statusCode === 200) return resolve(res);
        const parts = []; res.on('data', d => parts.push(d)).on('error', away).on('end', () => { let j = null; try { j = JSON.parse(Buffer.concat(parts)); } catch { /* a tunnel answers for the computer */ } if (!j) return away(); reject(Error(res.statusCode === 401 ? t('This phone was removed from the computer: install it again.', 'Ce téléphone a été retiré de l’ordinateur : installez-le de nouveau.') : j.error || 'HTTP ' + res.statusCode)); });
      });
      const timer = setTimeout(() => { req.destroy(); away(); }, timeout);
      req.on('error', () => { clearTimeout(timer); away(); });
      if (!body) req.end(); else if (typeof body === 'string') req.end(body); else pipeline(body, req).catch(() => {});
      if (body && typeof body !== 'string') clearTimeout(timer);
    });
  }
  const all = async res => { const parts = []; for await (const d of res) parts.push(d); return Buffer.concat(parts); };
  const json = async (route, value) => JSON.parse(await all(await call(route, value ? { method: 'POST', body: JSON.stringify(value), timeout: 60000 } : {})));
  return {
    ready: () => !!saved()?.token, name: () => saved()?.name || '',
    list: () => json('/api/sync/list'), files: () => json('/api/sync/files'), putFiles: x => json('/api/sync/files', x), vault: async () => all(await call('/api/sync/vault')), pack4offline: () => json('/api/pack'),
    async pack(repo, have, whole = false) { const r = await readPack(await call('/api/sync/pack', { method: 'POST', body: JSON.stringify({ repo, have, all: whole }), timeout: 300000 })); return { refs: r.value.refs, have: r.value.have, main: r.value.main, file: r.file, done: r.done }; },
    async take(repo, me, { refs, file }) { return JSON.parse(await all(await call('/api/sync/take', { method: 'POST', type: 'application/octet-stream', body: Readable.from(writePack({ repo, id: me.id, name: me.name, refs }, file)) }))); },
    async app(file) { await pipeline(await call('/api/sync/app', { timeout: 60000 }), fs.createWriteStream(file)); },
  };
}
module.exports = { createLink, readPack, writePack };
