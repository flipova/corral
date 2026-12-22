'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const config = require('./config.cjs');
const vault = require('./vault.cjs');
const {safeDestination,exportDocument} = require('./migration.cjs');
const print = require('./print.cjs');
const {TARGETS} = require('./translate.cjs');
const {window:win,workspace:ws,Uri} = vscode;

async function studio(dir,m,storage,send) {
  if (m.type==='selectModel') {
    const file=await safeDestination(dir,'corral.ai.json');
    const doc=await ws.openTextDocument(Uri.file(file));
    if(doc.isDirty) throw Error('Save model settings before editing.');
    const text=doc.getText();
    const data=JSON.parse(text);
    if((await config.inspect('ai',data)).length) throw Error('Fix model settings first.');
    const provider=await win.showQuickPick(Object.keys(data.models),{placeHolder:'Provider'});
    if(!provider) return true;
    const model=await win.showQuickPick(data.models[provider],{placeHolder:'Current model - '+data.selected[provider]});
    if(!model) return true;
    if(doc.isDirty||text!==doc.getText()) throw Error('Configuration changed. Try again.');
    data.selected[provider]=model;
    const edit=new vscode.WorkspaceEdit();
    edit.replace(doc.uri,new vscode.Range(doc.positionAt(0),doc.positionAt(text.length)),JSON.stringify(data,null,2)+'\n');
    if(!await ws.applyEdit(edit)) throw Error('Unable to edit model settings');
    await win.showTextDocument(doc,{preview:false,viewColumn:vscode.ViewColumn.Beside});
    return true;
  }
  if (m.type==='configEdit') {
    if (!config.pattern.test(m.name)) throw Error('Invalid configuration name');
    const file=await safeDestination(dir,m.name);
    const kind=m.name.slice(7,-5);
    if(m.create && Object.hasOwn(config.templates,kind)) {
      // written at once, with every key and its explanation: nothing to save by hand
      const content=JSON.stringify(config.templateFor(kind,String(vscode.env.language||'').startsWith('fr')?'fr':'en'),null,2)+'\n';
      await require('node:fs/promises').writeFile(file,content,{flag:'wx'}).catch(e=>{ if(e.code!=='EEXIST') throw e; });
    }
    await win.showTextDocument(Uri.file(file),{preview:false,viewColumn:vscode.ViewColumn.Beside});
    return true;
  }
  if(m.type==='vaultList'||m.type==='vaultChange') {
    const env=m.env;
    if(!vault.environments.includes(env)) throw Error('Unknown environment');
    const entries=await vault.getEnvironment(storage,dir,env);
    if(m.type==='vaultChange') {
      const name=m.name ?? await win.showInputBox({prompt:'New variable · '+env,
        validateInput:n=>!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)||entries.has(n)?'Use a unique variable name':null});
      if(name) {
        if(m.name!=null && !entries.has(name)) throw Error('Refresh the vault first');
        if(m.remove) {
          if(await win.showWarningMessage('Delete '+name+' from '+env+' in '+path.basename(dir)+'?',{modal:true},'Delete')==='Delete')
            await vault.updateEntry(storage,dir,env,name,null);
        } else {
          const value=await win.showInputBox({password:true,ignoreFocusOut:true,prompt:'Set '+name+' · '+env+' · '+path.basename(dir)});
          if(value!==undefined) await vault.updateEntry(storage,dir,env,name,value);
        }
      }
    }
    const items=await vault.getEnvironment(storage,dir,env);
    await send({type:'vaultRows',env,items:[...items].map(([name,item])=>({name,secret:item.secret}))});
    return true;
  }
  if(m.type==='library') {
    const files=await ws.findFiles(new vscode.RelativePattern(Uri.file(dir),'**/*.{md,mdx}'),'**/{node_modules,.git,dist,build,coverage}/**',1000);
    const names=files.map(u=>path.relative(dir,u.fsPath).split(path.sep).join('/')).sort();
    const languages=[];
    for(const code of Object.keys(TARGETS)) {
      const file=await safeDestination(dir,'documentation/i18n/'+code+'.json');
      if(await fs.stat(file).catch(()=>null)) languages.push(code);
    }
    await send({type:'libraryRows',names,languages});
    return true;
  }
  if(m.type==='newDoc') {
    const name=await win.showInputBox({prompt:'New Markdown document · repository relative path',value:'documentation/GUIDE-001_intro.md'});
    if(!name) return true;
    if(!/^[\w./ -]+\.md$/i.test(name)||name.split('/').some(s=>s.startsWith('.'))) throw Error('Choose a Markdown path inside the project');
    const file=await safeDestination(dir,name);
    const edit=new vscode.WorkspaceEdit();
    edit.createFile(Uri.file(file),{overwrite:false,ignoreIfExists:false});
    edit.insert(Uri.file(file),new vscode.Position(0,0),'<!-- corral:section:start id="intro" -->\n# Introduction\n\n<!-- corral:section:end id="intro" -->\n');
    if(!await ws.applyEdit(edit)) throw Error('Could not create document');
    await win.showTextDocument(Uri.file(file),{preview:false,viewColumn:vscode.ViewColumn.Beside});
    return true;
  }
  if(m.type==='translationRows'||m.type==='translationUpdate') {
    if(!Object.hasOwn(TARGETS,m.lang)) throw Error('Unknown language');
    const file=await safeDestination(dir,'documentation/i18n/'+m.lang+'.json');
    if((await fs.stat(file)).size>4*1024*1024) throw Error('Open large caches in the JSON editor');
    const doc=await ws.openTextDocument(Uri.file(file));
    const text=doc.getText();
    const cache=JSON.parse(text);
    if(cache.target!==m.lang||cache.version!==1||!cache.entries) throw Error('Invalid translation cache');
    if(m.type==='translationUpdate') {
      if(doc.version!==m.version||!Object.hasOwn(cache.entries,m.key)||typeof m.value!=='string'||!m.value.trim())
        throw Error('Translation is empty or changed. Reload the cache.');
      const entry=cache.entries[m.key];
      if(entry.src!==m.src||entry.tgt!==m.previous) throw Error('Translation changed. Reload the cache.');
      entry.tgt=m.value;
      const edit=new vscode.WorkspaceEdit();
      edit.replace(doc.uri,new vscode.Range(doc.positionAt(0),doc.positionAt(text.length)),JSON.stringify(cache,null,2)+'\n');
      if(!await ws.applyEdit(edit)) throw Error('Could not update translation');
      await win.showTextDocument(doc,{preview:false,viewColumn:vscode.ViewColumn.Beside,preserveFocus:true});
    }
    const rows=Object.entries(cache.entries).map(([key,{src,tgt}])=>({key,src,tgt}));
    await send({type:'translations',lang:m.lang,version:doc.version,rows,dirty:doc.isDirty});
    return true;
  }
  if(m.type==='translationEdit') {
    if(!Object.hasOwn(TARGETS,m.lang)) throw Error('Unknown language');
    const file=await safeDestination(dir,'documentation/i18n/'+m.lang+'.json');
    await win.showTextDocument(Uri.file(file),{preview:false,viewColumn:vscode.ViewColumn.Beside});
    return true;
  }
  if(!['docView','docEdit','docExport'].includes(m.type)) return false;
  if(typeof m.name!=='string'||!/[.]mdx?$/i.test(m.name)||m.name.split('/').some(s=>s.startsWith('.'))) throw Error('Invalid document');
  const file=await safeDestination(dir,m.name);
  if((await fs.stat(file)).size>2*1024*1024) throw Error('Document exceeds 2 MiB');
  const doc=await ws.openTextDocument(Uri.file(file));
  if(m.type==='docEdit') {
    await win.showTextDocument(doc,{preview:false,viewColumn:vscode.ViewColumn.Beside});
    await vscode.commands.executeCommand('markdown.showPreviewToSide',doc.uri);
    return true;
  }
  if(doc.isDirty) throw Error('Save your document before preview or export.');
  let source=doc.getText();
  if(/<!--\s*corral:section/i.test(source)) source=await exportDocument(dir,m.name,m.audience);
  else if(m.audience!=='internal') throw Error('Unfiltered Markdown requires Internal. Use Corral sections for audience filtering.');
  let missing=0;
  if(m.lang) {
    if(!Object.hasOwn(TARGETS,m.lang)||m.audience!=='public') throw Error('Choose Public to use a translation cache.');
    const cacheFile=await safeDestination(dir,'documentation/i18n/'+m.lang+'.json');
    const cacheDoc=await ws.openTextDocument(Uri.file(cacheFile));
    if(cacheDoc.isDirty) throw Error('Save the translation cache first.');
    const cache=JSON.parse(cacheDoc.getText());
    if(cache.target!==m.lang||cache.version!==1||!cache.entries) throw Error('Invalid translation cache');
    const translated=(await import('../services/docs-translation.mjs')).applyMarkdown(source,cache);
    missing=translated.missing.length;
    source=translated.text;
  }
  if(m.type==='docView') {
    await send({type:'previewDoc',name:m.name,source,missing});
    return true;
  }
  if(!['pdf','html','md'].includes(m.format)) throw Error('Unsupported format');
  if(missing && await win.showWarningMessage(missing+' untranslated segments. Export mixed languages?',{modal:true},'Export')!=='Export') return true;
  const target=await win.showSaveDialog({defaultUri:Uri.file(file.replace(/\.mdx?$/i,'-'+m.audience+(m.lang?'-'+m.lang:'')+'.'+m.format)),filters:{Document:[m.format]}});
  if(!target) return true;
  if(target.scheme!=='file'||path.extname(target.fsPath).toLowerCase()!=='.'+m.format||target.fsPath.toLowerCase()===file.toLowerCase()) throw Error('Choose a separate local output file with the selected extension');
  const data=m.format==='pdf'?await print.pdf(source):m.format==='html'?print.html(source):source;
  await fs.writeFile(target.fsPath,data,{flag:'wx'});
  void win.showInformationMessage('Created '+target.fsPath);
  return true;
}
module.exports={studio};
