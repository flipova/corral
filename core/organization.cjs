'use strict';
const enc = encodeURIComponent;
const login = u => String(u?.login || u?.username || '');
const idOf = u => String(u?.id ?? login(u));
const member = u => ({id:idOf(u),login:login(u),name:String(u.name||u.full_name||''),role:u.access_level==null?(u.role||'unknown'):({5:'minimal',10:'guest',15:'planner',20:'reporter',30:'developer',40:'maintainer',50:'owner'}[u.access_level]||String(u.access_level)),url:u.html_url||u.web_url||''});
const rateLimited = e => e?.code==='GITHUB_RATE_LIMIT' || e?.status===429 || /rate limit|quota exceeded/i.test(e?.message||'');
const segment = s => { s=String(s||'');if(!s||s.length>200||/[\/\\\x00-\x20]/.test(s)||s==='.'||s==='..')throw Error('Invalid identifier');return enc(s); };
const numeric = s => {s=String(s);if(!/^\d{1,20}$/.test(s)||!Number.isSafeInteger(Number(s))||Number(s)<1)throw Error('Numeric user/team ID required');return s;};
const kindOf = w => ['github','gitlab','gitea','forgejo'].includes(w.kind)?w.kind:(()=>{throw Error('Unsupported forge')})();
function routes(w) {
  const kind=kindOf(w), org=enc(w.org), group=kind==='gitlab', git=kind==='github';
  if(!w.org)throw Error('No organization/group configured');
  const root=group?'/groups/'+org:'/orgs/'+org;
  return {kind,root,group,git, members:root+(group?'/members/all':'/members'),teams:root+(group?'/subgroups':'/teams'),
    project:name=>group?'/projects/'+enc(w.org+'/'+name):'/repos/'+org+'/'+segment(name),
    teamMembers:id=>group?'/groups/'+numeric(id)+'/members/all':git?root+'/teams/'+segment(id)+'/members':'/teams/'+numeric(id)+'/members'};
}
function pageRoute(kind,route,page){return route+(route.includes('?')?'&':'?')+(kind==='gitea'||kind==='forgejo'?'limit=50':'per_page=100')+'&page='+page;}
async function pages(c,kind,route,max=3){
  const rows=[]; for(let page=1;page<=max;page++){const r=await c.send(pageRoute(kind,route,page));if(!Array.isArray(r))throw Error('Unexpected paginated response');rows.push(...r);if(r.length<(kind==='gitea'||kind==='forgejo'?50:100))return {rows,truncated:false};}return {rows,truncated:true};
}
function normalizedWork(x, repo, type){
  return {repo,type,id:String(x.iid??x.number??x.id),title:String(x.title||''),author:login(x.user||x.author),assignees:[...new Set([...(x.assignees||[]),...(x.assignee?[x.assignee]:[])].map(login).filter(Boolean))],reviewers:(x.requested_reviewers||x.reviewers||[]).map(login).filter(Boolean),branch:String(x.head?.ref||x.source_branch||''),updated:x.updated_at||'',url:x.html_url||x.web_url||''};
}
/** Visible current assigned/created work only. Never infer hours, productivity or absence from missing results. */
async function overview(where, c, repos=[], {maxRepos=8}={}) {
  const r=routes(where), problems=[], members=[], teams=[], work=[]; let incomplete=false, stopped=false;
  async function get(label,route){
    if(stopped)return [];
    try{const p=await pages(c,r.kind,route);if(p.truncated){incomplete=true;problems.push(label+': page limit reached');}return p.rows;}
    catch(e){incomplete=true;problems.push(label+': '+e.message);if(rateLimited(e))stopped=true;return [];}
  }
  members.push(...(await get('Members',r.members)).map(member).filter(x=>x.login));
  if(r.git){const before=problems.length;const admins=await get('Organization owners',r.root+'/members?role=admin');const a=new Set(admins.map(login));for(const m of members)m.role=a.has(m.login)?'owner':problems.length===before&&!stopped?'member (visible)':'unknown';}
  teams.push(...(await get(r.group?'Subgroups':'Teams',r.teams)).map(x=>({id:String(r.git?x.slug:x.id),name:x.name||x.path||x.slug,permission:x.permission||'',url:x.html_url||x.web_url||''})));
  const selected=[...new Set(repos)].slice(0,maxRepos);
  if(new Set(repos).size>selected.length){incomplete=true;problems.push('Repository limit reached; select a smaller set in Repositories.');}
  const scanned=[];
  for(const name of selected){
    if(stopped)break;
    const base=r.project(name), before=problems.length;
    const pulls=await get(name+' reviews',base+(r.group?'/merge_requests?state=opened':'/pulls?state=open'));
    const issues=await get(name+' issues',base+(r.group?'/issues?state=opened':'/issues?state=open'));
    work.push(...pulls.map(x=>normalizedWork(x,name,'review')),...issues.filter(x=>!x.pull_request).map(x=>normalizedWork(x,name,'issue')));
    if(problems.length===before)scanned.push(name);
  }
  return {members,teams,work,scanned,requested:selected,incomplete,problems};
}
async function teamOverview(where,c,id) {
  const r=routes(where);
  // Resolve team ID against the organization before querying or mutating it.
  const list=await pages(c,r.kind,r.teams);const t=list.rows.find(t=>String(r.git?t.slug:t.id)===String(id));
  if(!t)throw Error('Team/subgroup not found in this organization (or inaccessible)');
  const p=await pages(c,r.kind,r.teamMembers(id));return {name:t.name||t.path,members:p.rows.map(member),incomplete:p.truncated||list.truncated};
}
async function change(where,c,{action,user,role,team}){
  const r=routes(where), u=r.group?numeric(user):segment(user);let path,method,body;
  if(team){
    await teamOverview(where,c,team);
    if(r.group)throw Error('Subgroup membership changes must be made from its own namespace');
    if(r.git){path=r.root+'/teams/'+segment(team)+'/memberships/'+u;if(action!=='remove'){if(!['member','maintainer'].includes(role))throw Error('Invalid team role');body={role};}}
    else{path='/teams/'+numeric(team)+'/members/'+u;if(action!=='remove'&&role!=='member')throw Error('Team roles are configured on the forge');}
    method=action==='remove'?'DELETE':'PUT';
  } else if(r.git) {
    path=r.root+'/memberships/'+u;method=action==='remove'?'DELETE':'PUT';
    if(method==='PUT'){if(!['member','admin'].includes(role))throw Error('Invalid organization role');body={role};}
  } else if(r.group) {
    path=r.root+'/members'+(action==='add'?'':'/'+u);method=action==='remove'?'DELETE':action==='add'?'POST':'PUT';
    if(method!=='DELETE'){const n=Number(role);if(![10,20,30,40,50].includes(n))throw Error('Invalid GitLab access level');body={access_level:n,...(action==='add'?{user_id:Number(u)}:{})};}
  } else {
    if(action!=='remove')throw Error('Add organization members via an existing team');
    path=r.root+'/members/'+u;method='DELETE';
  }
  if(!['add','update','remove'].includes(action))throw Error('Invalid membership operation');
  return c.send(path,{method,...(body?{body:JSON.stringify(body)}:{})});
}
module.exports={overview,teamOverview,change,routes,normalizedWork,pages,rateLimited};
