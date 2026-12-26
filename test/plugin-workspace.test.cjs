'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../media/corral.js'),'utf8');
const code=source.slice(source.indexOf('  function tableSelection('),source.indexOf('  function vaultLayout('));
const commands=[];
const h=(tag,attrs,...kids)=>({tag,attrs:attrs||{},children:kids.flat(Infinity).filter(x=>x!=null&&x!==false)});
const btn=(label,onclick,opts)=>h('button',{onclick,...opts},label);
const {nextTable,tableView}=vm.runInNewContext(code+'\n({nextTable,tableView})',{h,btn,ic:x=>x,T:x=>x,t:x=>x,pluginBadge:x=>x,S:{plugins:{items:[]}},calling:()=>false,callKey:()=>'',tableAction:(tv,a,ids)=>commands.push({tv,a,ids}),state:(v,t)=>h('span',{tone:t},v),render:()=>{}});
function flat(v){return typeof v==='object'&&v?[v,...(v.children||[]).flatMap(flat)]:[];}
function find(v,fn){return flat(v).find(fn);}
test('key changes reset search, filters, selected rows, and tabs',()=>{
  const old={repo:'a',viewKey:'a:changes',q:'file',filter:{state:'dirty'},tab:'old',sel:new Set(['x']),calls:new Map(),busy:false};
  const next=nextTable(old,{repo:'a',viewKey:'a:branches',rows:[{id:'x'}],filter:{type:'local'}},'git');
  assert.equal(next.q,'');assert.equal(next.filter.type,'local');assert.equal(next.sel.size,0);assert.equal(next.tab,undefined);
  const same=nextTable(old,{repo:'a',viewKey:'a:changes',rows:[{id:'x'}]},'git');
  assert.equal(same.q,'file');assert.equal(same.filter.state,'dirty');assert.deepEqual([...same.sel],['x']);
  const other=nextTable(old,{repo:'b',viewKey:'a:changes',rows:[{id:'x'}]},'git');assert.equal(other.sel.size,0);
});
test('legacy plugin state is not changed by the new view keys',()=>{
  const old={repo:'a',q:'vault',filter:{level:'org'},sel:new Set(['x','gone']),busy:false};
  const next=nextTable(old,{repo:'b',rows:[{id:'x'}]},'legacy');assert.equal(next.q,'vault');assert.deepEqual([...next.sel],['x']);
});
test('navigation and operations have separate controls and dispatch their actual commands',()=>{
  const tv={source:'git-studio',repo:'a',viewKey:'a:changes',title:'Changes',rows:[{id:'a',cells:{file:'hello'}}],columns:[{id:'file',label:'File'}],actions:[{label:'History',command:'view',navigation:true,active:true,args:{page:'history'}},{label:'Stage',command:'operate',selection:true,args:{op:'stage'}}],select:true,selectionScope:'visible',sel:new Set(['a'])};
  const root=tableView(tv);
  const nav=find(root,x=>x.tag==='nav');const bar=find(root,x=>x.attrs.class==='tv-workspace-tools');
  assert.ok(nav&&bar);assert.equal(nav.children[0].attrs['aria-current'],'page');
  nav.children[0].attrs.onclick();assert.equal(commands.at(-1).a.args.page,'history');
  const stage=find(bar,x=>x.tag==='button'&&x.children.includes('Stage (1)'));assert.ok(stage);stage.attrs.onclick();assert.deepEqual([...commands.at(-1).ids],['a']);
});
test('diff renderer preserves whitespace, text and row tones without rendering markup',()=>{
  const tv={source:'git-studio',title:'Diff',layout:'diff',columns:[{id:'line',label:'#'},{id:'code',label:'Patch',mono:true,preserve:true}],rows:[{id:'1',tone:'ok',cells:{line:1,code:'  +<script>alert(1)</script>'}}]};
  const root=tableView(tv);const row=find(root,x=>x.tag==='tr'&&x.attrs.class?.includes('tv-diff-ok'));
  assert.ok(row);const patch=find(row,x=>x.attrs.class?.includes('tv-code'));assert.equal(patch.children[0],'  +<script>alert(1)</script>');
  assert.ok(!find(root,x=>x.tag==='script'));assert.equal(row.children.length,2);
});
test('a table that fits: shares of the columns, two lines per cell, a heading per group, filters that say something',()=>{
  const row=(id,repo)=>({id,facets:{repo,kind:'secret'},cells:{key:{text:'STRIPE_API_KEY',sub:'secret',mono:true},forge:{text:'published',tone:'ok',sub:'2026-12-24'},vault:''}});
  const tv={source:'vault-drift',title:'Vault',group:'repo',filters:[{id:'repo',label:'Repository',options:[{value:'a'},{value:'b'}]},{id:'kind',label:'Kind',options:[{value:'secret'}]}],foot:'x'.repeat(300),
    columns:[{id:'key',label:'Key',width:30},{id:'forge',label:'Forge',state:true,width:30},{id:'vault',label:'Vault',width:20}],rows:[row('1','a'),row('2','b')],select:true};
  const root=tableView(tv);const texts=flat(root).flatMap(x=>x.children.filter(c=>typeof c==='string'));
  const cols=flat(root).filter(x=>x.tag==='col').map(x=>x.attrs.style);assert.deepEqual(cols.slice(1,4),['width:37.5%','width:37.5%','width:25%']);
  assert.equal(flat(root).filter(x=>x.attrs.class==='tv-group').length,2);assert.ok(texts.includes('2026-12-24'));
  assert.equal(flat(root).filter(x=>x.tag==='select').length,1,'one kind only: no filter for it');assert.ok(find(root,x=>x.tag==='details'));
  tv.q='2026-12';assert.equal(flat(tableView(tv)).filter(x=>x.tag==='td'&&x.attrs['data-label']==='Key').length,2,'the second line is searched too');
  tv.q='';tv.rows=[row('1','a')];assert.equal(flat(tableView(tv)).filter(x=>x.attrs.class==='tv-group').length,0,'one repository: no heading');
});
