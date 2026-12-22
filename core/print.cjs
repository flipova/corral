'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {promisify} = require('node:util');
const exec = promisify(require('node:child_process').execFile);
const md = require('../media/markdown-it.min.js')({html:false});
md.disable(['image','link','autolink']);
function html(source) {
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>body{font:11pt/1.55 system-ui;max-width:780px;margin:2em auto;color:#203040;overflow-wrap:anywhere}
h1,h2,h3{break-after:avoid;color:#16546b}pre,blockquote{white-space:pre-wrap;background:#f1f5f8;padding:1em}
table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:.4em}tr{break-inside:avoid}@page{margin:18mm}</style>`+md.render(source);
}
async function pdf(source) {
  const candidates = process.platform==='win32' ?
    ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'] :
    ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/chromium','/usr/bin/google-chrome'];
  const browser=candidates.find(file=>require('node:fs').existsSync(file));
  if(!browser) throw Error('PDF needs Edge or Chrome. Export HTML and print from your browser.');
  const tmp=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'corral-print-'));
  try {
    const input=path.join(tmp,'document.html'), output=path.join(tmp,'document.pdf');
    await fs.writeFile(input,html(source));
    await exec(browser,['--headless=new','--disable-gpu','--disable-background-networking','--no-first-run',
      '--user-data-dir='+path.join(tmp,'profile'),'--no-pdf-header-footer','--print-to-pdf='+output,
      pathToFileURL(input).href],{timeout:60000,windowsHide:true});
    const result=await fs.readFile(output);
    if(result.subarray(0,5).toString()!=='%PDF-') throw Error('PDF generation failed.');
    return result;
  } finally { await fs.rm(tmp,{recursive:true,force:true,maxRetries:3}); }
}
module.exports={html,pdf};
