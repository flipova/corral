'use strict';
/**
 * The environments of the vault and their names on the forge: CORRAL_ENVIRONMENTS in corral.env, `dev, staging, prod`
 * when it is not set. `qa` is the environment `qa` of the forge; `eu=production-eu` gives it another name there. `dev`
 * is the computer: it is always there, and has no environment on the forge. `prod` is always there too, and is
 * `production` unless said otherwise. Values of an environment taken off the list stay in the vault, unseen.
 */
const ID = /^[a-z][a-z0-9-]{0,30}$/, FORGE = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,60}$/;
// words the vault keeps for itself in an entry
const TAKEN = new Set(['all', 'value', 'secret', 'pending', 'note', 'url', 'none', 'shared']);
const DEFAULT = 'dev, staging, prod';

/** { list: [{ id, forge }], problems: [text not understood] } */
function parse(text) {
  const list = [], problems = [];
  for (const raw of String(text || '').trim() ? String(text).split(',') : DEFAULT.split(',')) {
    const [id, name] = raw.split('=').map(x => x.trim());
    if (!id) continue;
    if (!ID.test(id) || TAKEN.has(id) || (name !== undefined && !FORGE.test(name)) || list.some(x => x.id === id)) { problems.push(raw.trim()); continue; }
    list.push({ id, forge: id === 'dev' ? '' : name || (id === 'prod' ? 'production' : id) });
  }
  if (!list.some(x => x.id === 'dev')) list.unshift({ id: 'dev', forge: '' });
  if (!list.some(x => x.id === 'prod')) list.push({ id: 'prod', forge: 'production' });
  return { list, problems };
}

let source = () => '', seen = null, kept = null;
/** Where the setting is read (host.cjs); asked again each time, so that a change counts at once. */
const use = fn => { source = fn; };
function list() { const text = String(source() || ''); if (text !== seen || !kept) { seen = text; kept = parse(text); } return kept.list; }
const ids = () => list().map(x => x.id);
/** The name of an environment on the forge; '' for dev, undefined for one that does not exist. */
const forgeName = id => list().find(x => x.id === id)?.forge;
/** { id: name on the forge }, without dev. */
const onForge = () => Object.fromEntries(list().filter(x => x.forge).map(x => [x.id, x.forge]));
/** The end of the name of a key, where the forge has no environments: __STAGING. */
const suffix = name => '__' + String(name).toUpperCase().replace(/[^A-Z0-9]+/g, '_');

module.exports = { DEFAULT, parse, use, list, ids, forgeName, onForge, suffix };
