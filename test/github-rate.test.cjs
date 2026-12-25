'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGitHubRateGuard } = require('../core/github-rate.cjs');
const { createFleetForge } = require('../core/fleetforge.cjs');
const makeResponse = (status, data, headers = {}) => ({ status, ok: status >= 200 && status < 300, headers: { get: k => headers[k] ?? null }, text: async () => JSON.stringify(data) });
const decode = (r, text) => { if (!r.ok) throw Object.assign(Error('HTTP ' + r.status), {status:r.status}); return JSON.parse(text); };
test('primary quota: all queued requests stop, no retry before reset', async () => {
  let now = 1000000, calls = 0;
  const g = createGitHubRateGuard({now:()=>now, sleep:async ms=>{now+=ms;}});
  const send = async () => { calls++; return makeResponse(403,{message:'API rate limit exceeded'},{'x-ratelimit-remaining':'0','x-ratelimit-reset':'1060'}); };
  const run = path=>g.run('https://api.github.com','token',path,'GET',send,decode);
  const a=await Promise.allSettled([run('/a'),run('/b'),run('/c')]);
  assert.equal(calls,1); assert.ok(a.every(x=>x.reason.code==='GITHUB_RATE_LIMIT'&&x.reason.retryAt>=1060000));
  now=1061001;
  await g.run('https://api.github.com','token','/a','GET',async()=>makeResponse(200,{ok:true}),decode);
});
test('conditional requests, duplicate reads, mutation spacing, and isolated principals', async () => {
  let now=1000000,calls=0;
  const g=createGitHubRateGuard({now:()=>now,sleep:async ms=>{now+=ms;}});
  const run=(auth,method,reply)=>g.run('https://api.github.com',auth,'https://api.github.com/repos/a/b/actions/variables',method,async h=>{calls++;return reply(h)},decode);
  const first=await Promise.all([run('a','GET',()=>makeResponse(200,{x:1},{etag:'abc'})),run('a','GET',()=>{throw Error('duplicate');})]);
  assert.deepEqual(first,[{x:1},{x:1}]); assert.equal(calls,1);
  assert.deepEqual(await run('a','GET',h=>{assert.equal(h['If-None-Match'],'abc');return makeResponse(304,{});}),{x:1});
  await run('b','GET',h=>{assert.equal(h['If-None-Match'],undefined);return makeResponse(200,{x:2});});
  await run('a','PUT',()=>makeResponse(200,{})); await run('a','PUT',()=>makeResponse(200,{})); assert.equal(now,1001000);
  await run('a','GET',h=>{assert.equal(h['If-None-Match'],undefined);return makeResponse(200,{x:3});});
});
test('secondary retry-after is respected; an ordinary permission 403 is not a quota', async () => {
  let now=1000000;const g=createGitHubRateGuard({now:()=>now});
  const run=(reply)=>g.run('https://api.github.com','a','/x','GET',async()=>reply,decode);
  await assert.rejects(run(makeResponse(403,{message:'Resource not accessible'})),e=>e.status===403&&!e.code);
  await assert.rejects(run(makeResponse(429,{message:'rate limited'},{'retry-after':'90'})),e=>e.code==='GITHUB_RATE_LIMIT'&&e.retryAt===1090000);
  now=1090001;assert.deepEqual(await run(makeResponse(200,{ok:true})),{ok:true});
});
test('fleet CI inventory stops after one rate error and never reports a complete scan', async () => {
  let calls=0;
  const f=createFleetForge({env:()=>({CORRAL_TOKEN:'fake'}),processEnv:{},starterOrigin:async()=>'',request:async()=>{calls++;return makeResponse(403,{message:'API rate limit exceeded'},{'x-ratelimit-remaining':'0','x-ratelimit-reset':String(Math.floor(Date.now()/1000)+60)});}});
  const r=await f.ciKeys({host:'github.com',org:'o',repo:'r'});
  assert.equal(calls,1);assert.equal(r.problems.length,1);assert.match(r.problems[0],/rate limit/);
});
