const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

test('Corral launcher opens one editor in the active group and reopens after disposal', () => {
  const commands = new Map(), editors = [], subscriptions = [];
  const launcher = {show(){this.visible=true;}};
  const vscode = {
    StatusBarAlignment:{Left:1},ViewColumn:{Active:-1,Beside:-2},
    EventEmitter:class{constructor(){this.l=[];this.event=f=>{this.l.push(f);return{dispose(){}};};}fire(v){this.l.forEach(f=>f(v));}dispose(){}},
    RelativePattern:class{constructor(b,p){this.base=b;this.pattern=p;}},
    TerminalProfile:class{constructor(o){this.options=o;}},
    env:{language:'en'},
    Uri:{joinPath:(_, ...parts)=>parts.join('/')},
    Disposable:{from:()=>({dispose(){}})},
    commands:{registerCommand:(id,fn)=>commands.set(id,fn),executeCommand:async()=>undefined},
    workspace:{getConfiguration:()=>({get(){}}),onDidSaveTextDocument(){},onDidChangeConfiguration(){},workspaceFolders:[],
      onDidChangeWorkspaceFolders:()=>({dispose(){}}),createFileSystemWatcher:()=>({onDidChange(){},onDidCreate(){},onDidDelete(){},dispose(){}})},
    window:{
      createStatusBarItem:()=>launcher,
      registerWebviewViewProvider:(id)=>({id,dispose(){}}), registerTreeDataProvider:(id)=>({id,dispose(){}}),
      registerTerminalProfileProvider:()=>({dispose(){}}),
      createWebviewPanel(id,title,group) {
        const tab={id,title,group,reveal(){this.shown=true;},onDidDispose(fn){this.close=fn;},
          webview:{asWebviewUri:v=>v,onDidReceiveMessage(){return{dispose(){}};},postMessage:async()=>true}};
        editors.push(tab);
        return tab;
      }
    }
  };
  // core/ui.cjs holds the vscode it was loaded with: a new one for this test, the former back after it
  const load=Module._load, ui=require.resolve('../core/ui.cjs'), former=require.cache[ui];
  try {
    delete require.cache[ui];
    Module._load=function(id,...args){return id==='vscode'?vscode:load.call(this,id,...args);};
    require('../extension.cjs').activate({subscriptions,extensionUri:'ext',workspaceState:{get:(k,d)=>d,update:async()=>undefined},globalState:{get:(k,d)=>d,update:async()=>undefined}});
    assert.ok(launcher.visible);
    const open=commands.get(launcher.command);
    open();
    open();
    assert.equal(editors.length,1);
    assert.equal(editors[0].group,vscode.ViewColumn.Active);
    assert.ok(editors[0].shown);
    assert.match(editors[0].webview.html,/corral\.js/);
    assert.match(editors[0].webview.html,/repo\.js/);
    editors[0].close();
    open();
    assert.equal(editors.length,2);
  } finally {
    Module._load=load; if(former) require.cache[ui]=former; else delete require.cache[ui];
    for(const item of subscriptions) item?.dispose?.();
  }
});
