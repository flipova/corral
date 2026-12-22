'use strict';
/**
 * Where to get each key, token and setting Corral asks for. The links live in one file, data/where-to-get.json, so
 * that keeping them up to date is one edit; every screen and plugin reads them through here.
 */
const DATA = require('../data/where-to-get.json');
const norm = x => (typeof x === 'string' ? { url: x } : x || null);

/**
 * `kind`: env | ai | forge | connectors | plugins; `key`: the key in that section (connectors: "s3", "chat.matrix"…).
 * `host` fills {host}. Returns { url, text } (text in the language asked) or null.
 */
function whereToGet(kind, key, { host = '', lang = 'en' } = {}) {
  const e = norm(DATA[kind]?.[key]);
  if (!e) return null;
  if (e.forge) return { url: '', text: e[lang] || e.en || '', forge: true };
  const url = String(e.url || '').replace(/\{host\}/g, host || 'github.com');
  return url || e[lang] || e.en ? { url, text: e[lang] || e.en || '' } : null;
}

module.exports = { whereToGet, DATA };
