'use strict';
/**
 * corral.env: the configuration of the workspace, the same file the CLI reads (KEY=value lines, `#` comments,
 * optional quotes). Edits keep every other line exactly as it was. A process variable of the same name wins, as in
 * the CLI; `state` says where each value comes from.
 */
const KNOWN = require('../data/env-keys.json');

const KEY = /^[A-Z][A-Z0-9_]{0,79}$/;

function unquote(value) {
  if (value.length > 1 && ((value[0] === '"' && value.endsWith('"')) || (value[0] === "'" && value.endsWith("'"))))
    return value.slice(1, -1).replace(/\\"/g, '"');
  return value;
}
const quote = value => (/^[A-Za-z0-9_./:@+,-]*$/.test(value) ? value : '"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"');

function parse(text) {
  const values = {};
  for (const raw of String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const body = line.startsWith('export ') ? line.slice(7).trim() : line;
    const at = body.indexOf('=');
    if (at < 1) continue;
    const key = body.slice(0, at).trim();
    if (KEY.test(key)) values[key] = unquote(body.slice(at + 1).trim());
  }
  return values;
}

function assertKey(key) {
  if (!KEY.test(String(key))) throw Error('Invalid key: capital letters, digits and underscores, starting with a letter.');
}

/** The text with KEY set to value (an existing line is replaced in place, else appended). */
function set(text, key, value) {
  assertKey(key);
  if (/[\r\n]/.test(String(value))) throw Error('A value cannot span several lines.');
  const lines = String(text || '').split(/\r?\n/);
  const eol = /\r\n/.test(text || '') ? '\r\n' : '\n';
  const line = key + '=' + quote(String(value));
  const at = lines.findIndex(l => new RegExp('^\\s*(export\\s+)?' + key + '\\s*=').test(l));
  if (at >= 0) lines[at] = line;
  else {
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    lines.push(line);
  }
  return lines.join(eol).replace(/(\r?\n)*$/, '') + eol;
}

function unset(text, key) {
  assertKey(key);
  const eol = /\r\n/.test(text || '') ? '\r\n' : '\n';
  const lines = String(text || '').split(/\r?\n/).filter(l => !new RegExp('^\\s*(export\\s+)?' + key + '\\s*=').test(l));
  return lines.join(eol).replace(/(\r?\n)*$/, '') + eol;
}

const known = key => KNOWN.find(k => k.key === key);
const isSecret = key => known(key)?.secret ?? /TOKEN|SECRET|PASSWORD|_KEY$/.test(key);
const mask = value => (!value ? '' : value.length <= 6 ? '••••' : value.slice(0, 3) + '••••' + value.slice(-2));

/**
 * Every known key and every key of the file: its value (masked when secret), and where it comes from.
 * `processEnv` is the extension host's environment.
 */
function state(text, processEnv = {}) {
  const file = parse(text);
  const keys = [...new Set([...KNOWN.map(k => k.key), ...Object.keys(file)])];
  return keys.map(key => {
    const info = known(key);
    const fromProcess = processEnv[key];
    const value = fromProcess !== undefined && fromProcess !== '' ? fromProcess : file[key] ?? info?.default ?? '';
    const source = fromProcess ? 'process' : Object.hasOwn(file, key) ? 'file' : info?.default ? 'default' : 'unset';
    const secret = isSecret(key);
    return {
      key, source, secret, set: source !== 'unset',
      shown: secret ? mask(value) : value,
      description: info?.description ?? '', help: info?.help ?? '', group: info?.group ?? 'custom',
    };
  });
}

/** What the guided setup needs: the forge, a token, the organization. */
function readiness(text, processEnv = {}) {
  const s = Object.fromEntries(state(text, processEnv).map(r => [r.key, r]));
  const token = ['GITHUB_TOKEN', 'CORRAL_TOKEN'].some(k => s[k]?.set);
  return { token, org: !!s.CORRAL_ORG?.set, host: s.CORRAL_HOST?.shown || 'github.com' };
}

module.exports = { KNOWN, parse, set, unset, state, readiness, isSecret, mask, assertKey };
