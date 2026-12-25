'use strict';
const { randomUUID, createHash } = require('node:crypto');
const targetKey = w => JSON.stringify([String(w.host).toLowerCase(), String(w.org), w.kind, new URL(w.api).href.replace(/\/$/, '')]);
const scopeKey = workspace => 'corral.work-accounts.' + createHash('sha256').update(String(workspace)).digest('hex');
const publicTarget = w => ({ host: w.host, org: w.org, kind: w.kind, api: w.api, label: w.label, web: w.web });
const clean = (s, max = 200) => { s = String(s || '').trim(); if (!s || s.length > max || /[\x00-\x1f\x7f]/.test(s)) throw Error('Invalid account field'); return s; };
const email = s => { s = clean(s); if (!/^[^\s<>@]+@[^\s<>@]+$/.test(s)) throw Error('Invalid Git email'); return s; };
/** Workspace-local metadata and VS Code secrets. No tokens ever leave the host API. */
function createWorkAccounts({ state, secrets, workspace, identify }) {
  let tail = Promise.resolve();
  const mutate = fn => { const p = tail.then(fn); tail = p.catch(() => {}); return p; };
  const secretKey = id => 'corral.work-account.token.' + id;
  const key = () => scopeKey(workspace());
  const read = k => state.get(k) || { profiles: [], active: {} };
  const write = (k, s) => state.update(k, s);
  const find = (s, id) => { const p = s.profiles.find(x => x.id === id); if (!p) throw Error('Unknown work account'); return p; };
  const matches = (p, w) => targetKey(p.target) === targetKey(w);
  async function list() {
    const s = read(key());
    return Promise.all(s.profiles.map(async p => ({ ...p, active: s.active[targetKey(p.target)] === p.id, configured: !!await secrets.get(secretKey(p.id)) })));
  }
  async function add(w, fields, token) {
    // Capture the workspace before any async operation. Reject credentials sent to non-HTTPS API endpoints.
    const k = key(), target = publicTarget(w);
    if (new URL(target.api).protocol !== 'https:' || new URL(target.api).username || new URL(target.api).password) throw Error('Work accounts require HTTPS API without credentials in the URL');
    token = clean(token, 4096);
    const label = clean(fields.label), gitName = clean(fields.gitName), gitEmail = email(fields.gitEmail);
    const me = await identify(w, token);
    const login = clean(me.login || me.username), id = randomUUID();
    return mutate(async () => {
      const s = read(k);
      if (s.profiles.some(p => matches(p,w) && p.login.toLowerCase() === login.toLowerCase())) throw Error('This account already exists for the target; replace its token instead');
      const p = { id, label, login, gitName, gitEmail, target, verifiedAt: new Date().toISOString() };
      await secrets.store(secretKey(id), token);
      try { await write(k, { ...s, profiles: [...s.profiles, p] }); } catch(e) { await secrets.delete(secretKey(id)); throw e; }
      return p;
    });
  }
  async function rotate(id, w, token) {
    const k = key(), p = find(read(k),id);
    if (!matches(p,w)) throw Error('Account belongs to another namespace or API endpoint');
    token = clean(token,4096);
    const me = await identify(w,token);
    if (String(me.login || me.username).toLowerCase() !== p.login.toLowerCase()) throw Error('Token belongs to another identity');
    return mutate(async () => { const s=read(k); find(s,id); await secrets.store(secretKey(id),token); await write(k,{...s,profiles:s.profiles.map(x=>x.id===id?{...x,verifiedAt:new Date().toISOString()}:x)}); return true; });
  }
  async function select(w,id) {
    const k=key();
    return mutate(async()=>{ const s=read(k), active={...s.active}, tk=targetKey(w);
      if(!id) delete active[tk];
      else { const p=find(s,id); if(!matches(p,w))throw Error('Account belongs to another namespace or API endpoint'); if(!await secrets.get(secretKey(id)))throw Error('Account credential missing; reconnect first'); active[tk]=id; }
      await write(k,{...s,active}); return true;
    });
  }
  async function remove(id) {
    const k=key();
    return mutate(async()=>{ const s=read(k);find(s,id);const active=Object.fromEntries(Object.entries(s.active).filter(([,v])=>v!==id)); await write(k,{profiles:s.profiles.filter(x=>x.id!==id),active}); await secrets.delete(secretKey(id)); return true; });
  }
  async function credential(w, id) {
    const s=read(key()), selected=id || s.active[targetKey(w)];
    if(!selected)return null;
    const p=find(s,selected); if(!matches(p,w))throw Error('Account belongs to another namespace or API endpoint');
    const token=await secrets.get(secretKey(p.id)); if(!token)throw Error('Selected work account has no credential; reconnect or select primary');
    return { token, source:'Work account: '+p.label, profile:p };
  }
  return {list,add,rotate,select,remove,credential};
}
/** HTTPS Git authorization only via child environment; no persisted token, command argument, redirect or trace. */
function gitAuthEnv(base, url, profile, token) {
  const u=new URL(url);
  if(u.protocol!=='https:' || u.username || u.password || u.search || u.hash || u.host.toLowerCase()!==profile.target.host.toLowerCase())throw Error('Only matching HTTPS remotes are supported for account-authenticated Git');
  const env={...base}; for(const k of Object.keys(env))if(/^GIT_(?:CONFIG(?:_.*)?|TRACE.*|CURL_VERBOSE|ASKPASS|TERMINAL_PROMPT)$/.test(k))delete env[k];
  const header='Authorization: Basic '+Buffer.from(profile.login+':'+token).toString('base64');
  const pairs=[['http.extraHeader',''],['http.'+u.href+'.extraHeader',header],['http.followRedirects','false'],['credential.helper','']];
  env.GIT_CONFIG_COUNT=String(pairs.length); pairs.forEach(([k,v],i)=>{env['GIT_CONFIG_KEY_'+i]=k;env['GIT_CONFIG_VALUE_'+i]=v;});
  env.GIT_TERMINAL_PROMPT='0'; env.GCM_INTERACTIVE='never'; return env;
}
module.exports={ createWorkAccounts, targetKey, scopeKey, publicTarget, gitAuthEnv };
