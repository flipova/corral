'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createGit } = require('../core/git.cjs');

const env = { ...process.env, GIT_AUTHOR_NAME:'Test',GIT_AUTHOR_EMAIL:'t@example.test',GIT_COMMITTER_NAME:'Test',GIT_COMMITTER_EMAIL:'t@example.test',GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1' };
const sh = (dir,...args)=>execFileSync('git',args,{cwd:dir,env,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trimEnd();

for (const blocked of [false,true]) test('delivery '+(blocked?'retains the work when CI fails':'publishes, merges exactly the reviewed commit and cleans its branch'), async t=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'corral-delivery-'));
  t.after(()=>fs.rm(tmp,{recursive:true,force:true}));
  const remote=path.join(tmp,'remote.git'),dir=path.join(tmp,'work'),other=path.join(tmp,'forge');
  sh(tmp,'init','--bare','-b','main',remote);
  sh(tmp,'clone',remote,dir);
  await fs.writeFile(path.join(dir,'a.txt'),'initial');
  sh(dir,'add','.');sh(dir,'commit','-m','init');sh(dir,'push','origin','main');sh(dir,'remote','set-head','origin','main');
  sh(tmp,'clone',remote,other);
  await fs.writeFile(path.join(dir,'a.txt'),'updated');
  let pr=null;
  const engine=createGit({run:async(bin,cwd,args)=>{
    if(bin==='git') {
      if(args.join(' ')==='remote get-url origin') return 'https://github.com/flipova/example.git';
      return sh(cwd,...args);
    }
    const [a,b]=args;
    if(a==='pr' && b==='list') return JSON.stringify(pr && args.includes(pr.state.toLowerCase())?[pr]:[]);
    if(a==='pr' && b==='create') {
      pr={number:1,url:'https://github.com/flipova/example/pull/1',state:'OPEN',headRefOid:sh(dir,'rev-parse','HEAD'),headRefName:'fix/update',baseRefName:'main',isCrossRepository:false,mergeStateStatus:'CLEAN',statusCheckRollup:[{status:'COMPLETED',conclusion:blocked?'FAILURE':'SUCCESS'}]};
      return pr.url;
    }
    if(a==='pr' && b==='view') return JSON.stringify(pr);
    if(a==='pr' && b==='merge'){
      assert.ok(args.includes('--match-head-commit'));assert.ok(args.includes(pr.headRefOid));assert.ok(!args.includes('--admin'));
      sh(other,'fetch','origin');sh(other,'merge','--no-ff','origin/fix/update','-m','Merge');sh(other,'push','origin','main');pr.state='MERGED';return '';
    }
    throw Error('Unexpected command: '+args.join(' '));
  }});
  const operations=[];
  const result=await engine.prepareDelivery(dir,{message:'fix: update',expected:await engine.status(dir),authorize:async op=>operations.push(op)});
  assert.equal(result.ready,!blocked);
  const local=sh(dir,'branch','--show-current');
  if(blocked){
    assert.equal(local,'fix/update');assert.ok(sh(dir,'ls-remote','--heads','origin','fix/update'));assert.ok(!operations.includes('mergeDelivery'));
  }else{
    assert.equal(local,'main');assert.equal(sh(dir,'ls-remote','--heads','origin','fix/update'),'');
    assert.equal(sh(dir,'branch','--list','fix/update'),'');assert.equal(await fs.readFile(path.join(dir,'a.txt'),'utf8'),'updated');assert.ok(operations.includes('deleteDelivery'));
  }
});
