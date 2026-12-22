const test = require('node:test');
const assert = require('node:assert/strict');
const cli = require('../core/github-cli.cjs');
const {createGit} = require('../core/git.cjs');

test('resolves a new Windows installation without relying on a refreshed PATH',()=>{
  const file = 'D:\\Apps\\GitHub CLI\\gh.exe';
  assert.equal(cli.executable('gh','win32',{ProgramFiles:'D:\\Apps'},p=>p===file),file);
  assert.equal(cli.executable('/custom/gh'),'/custom/gh');
  assert.equal(cli.executable('gh','linux',{},()=>false),'gh');
});

test('CLI detection separates missing, signed out and connected without returning auth output',async()=>{
  const run = async (_,args)=>{
    if(args[0]==='--version') return {stdout:'gh version 2.108.0 (date)'};
    throw Object.assign(Error(),{stderr:'not logged into any GitHub hosts'});
  };
  assert.equal((await cli.check('gh',false,run)).state,'installed');
  assert.equal((await cli.check('gh',true,run)).state,'login');
  assert.equal((await cli.check('gh',true,async()=>{throw Error();})).state,'missing');
  const result=await cli.check('gh',true,async(_,args)=>args[0]==='auth'?{stdout:'private'}:run(_,args));
  assert.equal(result.state,'connected');
  assert.doesNotMatch(JSON.stringify(result),/private/);
});

test('missing CLI provides a recovery path',async()=>{
  const git=createGit({gh:'missing-corral-test-executable'});
  await assert.rejects(git.githubIdentity(process.cwd()),{code:'GH_MISSING',message:/githubCliPath/});
});
