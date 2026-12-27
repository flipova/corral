'use strict';
/** The credential helper of git where there is no VS Code: the forge token of Corral for its host, over https only. */
const path = require('node:path');
const { createSecrets } = require('./vscode.cjs');
if (process.argv[2] === 'get') {
  let text = ''; process.stdin.on('data', d => { text += d; }).on('end', () => {
    const q = Object.fromEntries(text.split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    if (q.protocol !== 'https' || !q.host) return;
    const token = createSecrets(process.env.CORRAL_HOME || path.join(require('node:os').homedir(), '.corral', 'phone')).all()['corral:forge-token:' + q.host];
    // oauth2: the name GitLab wants; GitHub, Gitea and Forgejo take any with a token
    if (token && !/[\r\n]/.test(token)) process.stdout.write('username=' + (q.username || 'oauth2') + '\npassword=' + token + '\n');
  });
}
