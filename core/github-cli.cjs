'use strict';
const {existsSync} = require('node:fs');
const path = require('node:path');
const {promisify} = require('node:util');
const exec = promisify(require('node:child_process').execFile);

function executable(setting, platform = process.platform, env = process.env, exists = existsSync) {
  if (setting && setting !== 'gh') return setting;
  const paths = platform === 'win32'
    ? [env.ProgramW6432, env.ProgramFiles, env['ProgramFiles(x86)'], 'C:/Program Files']
      .filter(Boolean).map(base => path.win32.join(base, 'GitHub CLI', 'gh.exe'))
    : ['/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh'];
  return paths.find(exists) || 'gh';
}

async function check(bin, auth = false, run = exec) {
  const options = {windowsHide:true,timeout:10000,env:{...process.env,GH_PROMPT_DISABLED:'1'}};
  let version;
  try {
    const {stdout} = await run(bin,['--version'],options);
    version = /^gh version (\S+)/m.exec(stdout)?.[1];
    if (!version) return {state:'missing',detail:'The configured program is not GitHub CLI.'};
  } catch {
    return {state:'missing',detail:'GitHub CLI unavailable. Install gh or set corral.githubCliPath, then check again.'};
  }
  if (!auth) return {state:'installed',detail:'GitHub CLI '+version};
  try {
    await run(bin,['auth','status','--hostname','github.com'],options);
    return {state:'connected',detail:'GitHub CLI '+version+' · Connected to github.com'};
  } catch (e) {
    const signedOut = /not logged|auth login|token.*invalid/i.test(e.stderr || '');
    return signedOut ? {state:'login',detail:'Sign in to GitHub in the terminal, then check again.'}
      : {state:'unknown',detail:'Could not verify GitHub access. Check your connection and account.'};
  }
}
module.exports = {executable,check};
