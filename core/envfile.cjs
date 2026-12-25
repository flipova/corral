'use strict';
/**
 * corral.env: what this workspace sets differently (KEY=value lines, `#` comments, optional quotes). Edits keep every
 * other line exactly as it was.
 *
 * One place per setting. data/env-keys.json is the only list of the keys: the ones the code reads, and the retired
 * ones with the place that replaced them (a test keeps the list and the code in step). A value is looked for, in this
 * order: the process, corral.env, what the starter folder already says (`derived`: its git remote), the default.
 * `resolve` is the only way to read them; `state` says where each one comes from; `cleanup` finds what is in corral.env
 * for nothing.
 */
const ALL = require('../data/env-keys.json');
const KNOWN = ALL.filter(k => !k.retired);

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

const known = key => ALL.find(k => k.key === key);
const isSecret = key => known(key)?.secret ?? /TOKEN|SECRET|PASSWORD|_KEY$/.test(key);
const mask = value => (!value ? '' : value.length <= 6 ? '••••' : value.slice(0, 3) + '••••' + value.slice(-2));

/** One value and where it comes from: process, file, derived, default, unset. */
function lookup(key, file, processEnv, derived) {
  const info = known(key);
  if (processEnv[key]) return { value: processEnv[key], source: 'process' };
  if (file[key] && !info?.process) return { value: file[key], source: 'file' };
  if (derived[key]) return { value: derived[key], source: 'derived' };
  if (info?.default) return { value: info.default, source: 'default' };
  return { value: '', source: 'unset' };
}

/** The settings in effect: { KEY: value }, the unset ones absent. Keys of corral.env unknown to Corral are kept (plugins read some). */
function resolve(text, { processEnv = {}, derived = {} } = {}) {
  const file = parse(text), out = {};
  for (const key of new Set([...ALL.map(k => k.key), ...Object.keys(file)])) {
    const r = lookup(key, file, processEnv, derived);
    if (r.value) out[key] = r.value;
  }
  return out;
}

/**
 * Every key in use and every key of the file: its value (masked when secret), and where it comes from. A retired key is
 * listed only when the file still has it. `processEnv` is the extension host's environment.
 */
function state(text, processEnv = {}, derived = {}) {
  const file = parse(text);
  const keys = [...new Set([...KNOWN.map(k => k.key), ...Object.keys(file)])];
  return keys.map(key => {
    const info = known(key);
    const { value, source } = lookup(key, file, processEnv, derived);
    const secret = isSecret(key);
    return {
      key, source, secret, set: source !== 'unset', process: !!info?.process,
      shown: secret ? mask(value) : value,
      description: info?.description ?? '', help: info?.help ?? '', group: info?.retired ? 'retired' : info?.group ?? 'custom',
      ...(info?.retired ? { retired: info.retired } : {}),
    };
  });
}

/**
 * What corral.env holds for nothing: [{ key, kind, why: { en, fr }, to }].
 *   unused     no code reads it any more
 *   move       another file or setting is its place (`to`): the value goes there
 *   same       the git remote or the default already gives this very value
 */
function cleanup(text, { derived = {} } = {}) {
  const file = parse(text), out = [];
  for (const [key, value] of Object.entries(file)) {
    const info = known(key);
    if (!info) continue;
    if (info.retired) out.push({ key, kind: info.to && value ? 'move' : 'unused', why: info.retired, ...(info.to && value ? { to: info.to } : {}) });
    else if (info.process) out.push({ key, kind: 'unused', why: { en: 'read from the system environment only', fr: 'lue seulement dans l’environnement du système' } });
    else if (value && !info.secret) {
      const without = lookup(key, {}, {}, derived);
      if (without.value === value) out.push({ key, kind: 'same', why: without.source === 'derived' ? { en: 'the git remote of the starter folder says the same', fr: 'le remote git du dossier de départ dit la même chose' } : { en: 'this is the default value', fr: 'c’est la valeur par défaut' } });
    }
  }
  return out;
}

/** What the guided setup needs: the forge, a token, the organization. */
function readiness(text, processEnv = {}, derived = {}) {
  const s = Object.fromEntries(state(text, processEnv, derived).map(r => [r.key, r]));
  const token = ['CORRAL_TOKEN', 'GITHUB_TOKEN', 'GITLAB_TOKEN', 'GITEA_TOKEN', 'FORGEJO_TOKEN'].some(k => s[k]?.set);
  return { token, org: !!s.CORRAL_ORG?.set, host: s.CORRAL_HOST?.shown || 'github.com' };
}

module.exports = { ALL, KNOWN, resolve, cleanup, parse, set, unset, state, readiness, isSecret, mask, assertKey };
