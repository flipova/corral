'use strict';

const { createDecipheriv, scrypt } = require('node:crypto');
const { promisify } = require('node:util');

const derive = promisify(scrypt);
const { ids } = require('./environments.cjs');
const secretName = /^[A-Za-z_][A-Za-z0-9_]*$/;
const projectKey = (root, environment) => 'corral:environment:' + root + ':' + environment;

async function decodeVault(text, passphrase) {
  const envelope = JSON.parse(text);
  if (envelope?.v !== 1 || envelope.alg !== 'aes-256-gcm' || envelope.kdf !== 'scrypt') {
    throw Error('Unsupported Corral vault format.');
  }
  function field(name, size) {
    if (typeof envelope[name] !== 'string' || !/^[a-zA-Z0-9+/]+={0,2}$/.test(envelope[name])) {
      throw Error('Invalid Corral vault envelope.');
    }
    const result = Buffer.from(envelope[name], 'base64');
    if (result.toString('base64') !== envelope[name] || (size && result.length !== size)) {
      throw Error('Invalid Corral vault envelope.');
    }
    return result;
  }
  const salt = field('salt', 16);
  const iv = field('iv', 12);
  const tag = field('tag', 16);
  const data = field('data');
  const key = await derive(passphrase, salt, 32);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(data), decipher.final()]);
    try {
      const payload = JSON.parse(plain.toString('utf8'));
      if (![1, 2].includes(payload?.v)) throw Error('Unsupported vault payload version.');
      return payload;
    } finally { plain.fill(0); }
  } catch {
    throw Error('Could not open this Corral vault. Verify the file and passphrase.');
  } finally { key.fill(0); }
}

function environmentEntries(payload, repo, environment) {
  if (!ids().includes(environment)) throw Error('Unsupported vault environment.');
  const bucket = payload.repos && Object.hasOwn(payload.repos, repo) ? payload.repos[repo] : undefined;
  const values = new Map();
  for (const entries of [payload.shared, bucket]) {
    for (const [name, entry] of Object.entries(entries || {})) {
      if (!secretName.test(name) || !entry || typeof entry !== 'object') continue;
      const value = Object.hasOwn(entry, environment) ? entry[environment] : entry.value;
      if (typeof value === 'string' && value) values.set(name, { value, secret: entry.secret === true });
    }
  }
  return values;
}

async function importEnvironment(storage, root, environment, incoming) {
  const key = projectKey(root, environment);
  const old = new Map(JSON.parse((await storage.get(key)) || '[]'));
  let added = 0;
  for (const [name, value] of incoming) {
    if (!old.has(name)) { old.set(name, value); added++; }
  }
  if (added) await storage.store(key, JSON.stringify([...old]));
  return added;
}

async function getEnvironment(storage, root, environment) {
  return new Map(JSON.parse((await storage.get(projectKey(root, environment))) || '[]'));
}

async function updateEntry(storage, root, environment, name, value) {
  if (!ids().includes(environment) || typeof name !== 'string' || !secretName.test(name))
    throw Error('Invalid environment or variable name.');
  const entries = await getEnvironment(storage, root, environment);
  if (value === null) entries.delete(name);
  else {
    if (typeof value !== 'string' || !value) throw Error('A value is required.');
    entries.set(name, {value, secret: entries.get(name)?.secret ?? true});
  }
  await storage.store(projectKey(root, environment), JSON.stringify([...entries]));
}
module.exports = { updateEntry, decodeVault, get environments() { return ids(); }, environmentEntries, getEnvironment, importEnvironment };
