const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {inspect,scan} = require('../core/config.cjs');
const vault = require('../core/vault.cjs');
const {html} = require('../core/print.cjs');

test('configuration checks identify inconsistent values in every supported file', async () => {
  for (const [kind,value] of Object.entries({
    ai:{models:{x:['a']},selected:{x:'b'}},licenses:{deny:['X'],review:['X'],own:[]},
    work:{types:['feat'],typeByLabel:{bug:'fix'}},policy:{roles:{admin:['x']},approvals:{required:-1}},
    ecosystems:{lang:{markers:[],commands:{test:1}}},product:{version:'bad'},release:{kind:'unknown'}
  })) assert.ok((await inspect(kind,value)).length,kind);
  assert.deepEqual(await inspect('release',{kind:'node'}),[]);
  assert.deepEqual(await inspect('product',{version:'1.0.0'}),[]);
});

test('inventory differentiates optional, malformed and unregistered files', async t => {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'corral-config-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.writeFile(path.join(root,'corral.ai.json'),'{bad');
  await fs.writeFile(path.join(root,'corral.extra.json'),'{"test":true}');
  const rows=await scan(root);
  assert.ok(rows.find(r=>r.kind==='product').missing);
  assert.equal(rows.find(r=>r.kind==='work'),undefined,'starter files are not proposed in a repository');
  assert.match(rows.find(r=>r.kind==='ai').issues[0],/Invalid JSON/);
  assert.match(rows.find(r=>r.kind==='extra').issues[0],/no registered consumer/);
  const starter=await scan(root,'starter');
  assert.ok(starter.find(r=>r.kind==='work').missing);
  assert.equal(starter.find(r=>r.kind==='product'),undefined);
});

test('vault updates are isolated by environment and preserve imported variable flags', async () => {
  const data=new Map();
  const storage={get:k=>data.get(k),store:(k,v)=>data.set(k,v)};
  const read=env=>vault.getEnvironment(storage,'repo',env);
  await vault.importEnvironment(storage,'repo','dev',new Map([['A',{value:'one',secret:false}]]));
  await vault.updateEntry(storage,'repo','dev','A','two');
  assert.deepEqual((await read('dev')).get('A'),{value:'two',secret:false});
  await vault.updateEntry(storage,'repo','prod','A','three');
  await vault.updateEntry(storage,'repo','dev','A',null);
  assert.equal((await read('dev')).size,0);
  assert.equal((await read('prod')).get('A').secret,true);
  await assert.rejects(vault.updateEntry(storage,'repo','dev','bad name','x'));
});

test('print renderer formats Markdown without active HTML or remote images',()=>{
  const text=html('# Header\n\n<script>alert(1)</script>\n\n![image](https://example.com/image)');
  assert.match(text,/<h1>Header/);
  assert.doesNotMatch(text,/<script|<img/);
});

test('config: the plugins lock and the files of plugins have a consumer', async () => {
  const { inspect } = require('../core/config.cjs');
  assert.deepEqual(await inspect('plugins', { plugins: { a: { enabled: true } } }), []);
  assert.deepEqual(await inspect('vault-template', { shared: {} }), []);
  assert.deepEqual(await inspect('anything', { $plugin: 'my-plugin', x: 1 }), []);
  assert.match((await inspect('anything', { x: 1 }))[0], /no registered consumer/);
});
