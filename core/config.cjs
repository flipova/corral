'use strict';
const fs = require('node:fs/promises');
const { safeDestination } = require('./migration.cjs');
const pattern = /^corral(?:\.[a-zA-Z0-9_-]+)+\.json$/;
const schemas = require('./schemas.cjs');
/** A new file: every key with a neutral value and its `$doc` (see schemas.cjs). */
const templateFor = (kind, lang = 'en') => schemas.template(kind, lang);
const templates = Object.fromEntries(['work', 'policy', 'licenses', 'ecosystems', 'ai', 'release', 'product'].map(k => [k, templateFor(k)]));
const str = x => typeof x==='string' && !!x.trim();
const object = x => x && typeof x==='object' && !Array.isArray(x);
const strings = x => Array.isArray(x) && x.every(str);
const map = (x,fn) => object(x) && Object.keys(x).every(k=>str(k)&&fn(x[k],k));
const commands = x => map(x,str) && Object.keys(x).length>0;
async function inspect(kind,data) {
  const issues = [];
  const check = (ok,msg) => { if (!ok) issues.push(msg); };
  if (!object(data) || !Object.keys(data).length) return ['Expected a non-empty JSON object'];
  switch (kind) {
    case 'work':
      check(strings(data.types) && data.types.length && data.types.every(t=>/^[\w-]+$/.test(t)), 'types needs branch prefixes');
      check(map(data.typeByLabel??{},t=>strings(data.types)&&data.types.includes(t)), 'typeByLabel must reference types');
      check(data.typeDescriptions===undefined || map(data.typeDescriptions,d=>str(d)||(object(d)&&Object.values(d).every(str))) && Object.keys(data.typeDescriptions).every(t=>strings(data.types)&&data.types.includes(t)), 'typeDescriptions: a type of types → when to use it (a text, or { "en": …, "fr": … })');
      check(map(data.labels??{},str) && map(data.areas??{},strings), 'Check labels and area patterns');
      for (const key of ['reviewers','teamReviewers']) check(strings(data[key]??[]),key+' must list names');
      for (const key of ['requireIssue','autoLabel']) check(data[key]===undefined || typeof data[key]==='boolean',key+' must be boolean');
      if (data.sizes!==undefined) check(Array.isArray(data.sizes)&&data.sizes.every((x,i)=>Number.isInteger(x)&&x>(data.sizes[i-1]??0)), 'sizes must increase');
      break;
    case 'policy':
      try { issues.push(...(await import('../services/policy-model.mjs')).validate(structuredClone(data))); }
      catch { issues.push('Invalid roles or approval settings'); }
      if (!data.github && !data.roles?.admin?.length && data.default!=='admin') issues.push('No local administrator assigned');
      break;
    case 'licenses': {
      const seen = new Set();
      for (const k of ['deny','review','own']) {
        if (!strings(data[k])) issues.push(k+' must be a list of license identifiers');
        else for (const id of data[k]) {
          check(!seen.has(id),'Duplicate license rule in '+k);
          seen.add(id);
        }
      }
      break;
    }
    case 'ecosystems':
      for (const [id,d] of Object.entries(data).filter(([id])=>!schemas.isMeta(id))) {
        check(strings(d?.markers)&&d.markers.length,id+'.markers must list detection files');
        check(commands(d?.commands),id+'.commands needs task commands');
        check(strings(d?.setup??[]),id+'.setup must list commands');
      }
      break;
    case 'ai':
      check(map(data.models,(list,k)=>strings(list)&&list.length&&list.includes(data.selected?.[k]) && !list.includes('model-id')) &&
        map(data.selected,(_,k)=>Object.hasOwn(data.models,k))&&Object.keys(data.models).length,
        'Each provider needs models and a selected model from that list');
      break;
    case 'release': {
      const model=await import('../services/release-kinds.mjs');
      check(model.KIND_IDS.includes(data.kind),'kind must be '+model.KIND_IDS.join(', '));
      const publication=model.declaredPublication(JSON.stringify(data));
      if(publication?.error) issues.push(publication.error);
      if(data.tagPrefix!==undefined) check(typeof data.tagPrefix==='string'&&(data.tagPrefix===''||!!require('./project.cjs').splitTag(data.tagPrefix+'0.0.0')),'tagPrefix must be a tag prefix such as "v", "app@" or "@org/app@"');
      break;
    }
    case 'product':
      if(data.version!==undefined) check(str(data.version)&&require('./project.cjs').semverTag.test(data.version),'Invalid product version');
      if(data.commands!==undefined) check(commands(data.commands),'Invalid product commands');
      break;
    case 'plugins':
      check(object(data.plugins), 'plugins: the plugins of the fleet, by id (written by Corral)');
      for (const [id, p] of Object.entries(object(data.plugins) ? data.plugins : {})) check(object(p) && (p.enabled === undefined || typeof p.enabled === 'boolean'), id + ': enabled must be true or false');
      break;
    case 'vault-places':
      check(data.repos===undefined||object(data.repos),'repos must be an object');
      break;
    default:
      // a file kept by a plugin: its "$plugin" key, or a file a plugin of the library is known to keep
      if (!pluginOf(kind, data)) issues.push('Custom configuration · no registered consumer');
  }
  return issues;
}
/** Files written by plugins of the library (corral.<name>.json → plugin id), for those that do not say it themselves. */
const PLUGIN_FILES = { 'vault-template': 'vault-template', 'vault-rotation': 'vault-rotate' };
function pluginOf(kind, data) {
  const id = typeof data?.$plugin === 'string' && /^[a-z][a-z0-9-]{1,39}$/.test(data.$plugin) ? data.$plugin : PLUGIN_FILES[kind];
  return id || null;
}
/**
 * Where each Corral file belongs (as in the CLI): the starter folder holds what applies to the whole fleet, a
 * repository what describes it. `scan(dir, scope)` proposes the files missing for that scope only; a file of the
 * other scope found in a repository is still read (a repository may tighten its own policy).
 */
const SCOPES = { starter: ['policy', 'work', 'licenses', 'ecosystems', 'ai'], repo: ['product', 'release'] };
async function scan(dir, scope = 'repo', lang = 'en') {
  const names=new Set((await fs.readdir(dir)).filter(n=>pattern.test(n)));
  const rows=[];
  for(const kind of SCOPES[scope] || Object.keys(templates)) {
    const name='corral.'+kind+'.json';
    if (!names.has(name)) rows.push({name,kind,missing:true});
  }
  for(const name of names) {
    const kind=name.slice(7,-5);
    try {
      const file=await safeDestination(dir,name);
      if ((await fs.stat(file)).size>1048576) throw Error('Configuration exceeds 1 MiB');
      const data=JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''));
      const issues=await inspect(kind,data);
      const row={name,kind,issues,scope:SCOPES.starter.includes(kind)||kind==='plugins'||pluginOf(kind,data)?'starter':SCOPES.repo.includes(kind)?'repo':'custom',keys:schemas.missingKeys(kind,data,lang)};
      if (!issues.length) {
        switch(kind) {
          case 'work': row.data={types:data.types,typeDescriptions:data.typeDescriptions||{}}; break;
          case 'licenses': row.data={deny:data.deny,review:data.review,own:data.own}; break;
          case 'policy': row.data={default:data.default,github:!!data.github,approvals:{required:data.approvals?.required}}; break;
          case 'ai': row.data={selected:data.selected}; break;
          case 'ecosystems':
            row.data=Object.fromEntries(Object.entries(data).filter(([id])=>!schemas.isMeta(id)).map(([id,e])=>[id,{markers:e.markers,tasks:Object.keys(e.commands)}]));
            break;
          case 'product': row.data={version:data.version,tasks:Object.keys(data.commands||{})}; break;
          case 'release': row.data={kind:data.kind}; break;
          case 'plugins': { const list=Object.entries(data.plugins||{}); row.data={enabled:list.filter(([,p])=>p.enabled!==false).length,total:list.length}; break; }
          default: if (pluginOf(kind,data)) row.data={plugin:pluginOf(kind,data)};
        }
      }
      rows.push(row);
    } catch(e) { rows.push({name,kind,issues:[e instanceof SyntaxError?'Invalid JSON · open to locate the syntax error':e.message]}); }
  }
  return rows.sort((a,b)=>Number(!!a.missing)-Number(!!b.missing));
}
module.exports={scan,inspect,templates,templateFor,pattern,SCOPES,pluginOf};
