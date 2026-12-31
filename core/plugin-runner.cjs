'use strict';
/**
 * The process of one plugin command. It loads the plugin, gives it `corral` (every call goes to Corral through IPC,
 * where permissions are checked), runs the command and sends back its result.
 */
let next = 0;
const waiting = new Map();
const call = (method, params) => new Promise((resolve, reject) => {
  const id = ++next;
  waiting.set(id, { resolve, reject });
  process.send({ type: 'call', id, method, params });
});

process.on('message', async msg => {
  if (msg?.type === 'reply') {
    const w = waiting.get(msg.id);
    if (!w) return;
    waiting.delete(msg.id);
    return msg.error ? w.reject(new Error(msg.error)) : w.resolve(msg.value);
  }
  if (msg?.type !== 'run') return;
  try {
    const os = require('node:os');
    const mod = require(msg.main);
    const commands = typeof mod.activate === 'function' ? await mod.activate({ plugin: msg.plugin }) : mod;
    const fn = commands?.[msg.command];
    if (typeof fn !== 'function') throw new Error('The plugin does not export the command ' + msg.command);
    const corral = {
      plugin: msg.plugin,
      version: require('../package.json').version,
      features: ['graph-live'], // what a view may count on: `state` on a node, `next` on a graph, partial looks from a form
      language: msg.language === 'fr' ? 'fr' : 'en',
      os: { platform: process.platform, arch: process.arch, release: os.release() },
      out: (text, tone) => call('out', { text: String(text), tone }),
      show: view => call('show', { view: JSON.parse(JSON.stringify(view)) }),
      fleet: () => call('fleet'),
      env: key => call('env', { key }),
      pick: (items, options) => call('pick', { items, options }),
      input: (prompt, options) => call('input', { prompt, ...(options || {}) }),
      confirm: (message, detail) => call('confirm', { message, detail }),
      exec: (program, args, options) => call('exec', { program, args: args || [], ...(options || {}) }),
      terminal: (name, lines, options) => call('terminal', { name, lines: [].concat(lines || []), window: !!options?.window }),
      fetchJson: url => call('fetchJson', { url }),
      readFile: file => call('readFile', { file }),
      list: dir => call('list', { dir }),
      page: file => call('readPage', { file }),
      terminals: { list: () => call('terminalList'), text: id => call('terminalText', { id }), screen: id => call('terminalScreen', { id }), type: (id, text, options) => call('terminalType', { id, text, enter: options?.enter }), key: (id, key) => call('terminalKey', { id, key }), create: options => call('terminalCreate', { ...(options || {}) }), show: id => call('terminalShow', { id }), close: id => call('terminalClose', { id }), phones: () => call('terminalPhones'), forget: () => call('terminalForget') },
      code: { usage: (keys, options) => call('codeUsage', { keys, repos: options?.repos }) },
      ci: repo => call('ciContract', { repo }),
      ciRender: (repo, model) => call('ciRender', { repo, model }),
      ciWrite: (repo, model) => call('ciWrite', { repo, model }),
      ciUpgrade: repo => call('ciUpgrade', { repo }),
      writeFile: (file, text) => call('writeFile', { file, text }),
      run: line => call('run', { line }),
      ecosystem: () => call('ecosystem'),
      release: repo => call('releaseInfo', { repo }),
      connector: (id, action, args) => call('connector', { id, action, args }),
      fetchRaw: (url, init) => call('fetchRaw', { url, ...(init || {}) }),
      whereToGet: (kind, key) => call('whereToGet', { kind, key }),
      offerLink: (url, label) => call('offerLink', { url, label }),
      vault: { resolve: (repo, env, purpose) => call('vaultResolve', { repo, env, purpose }), plan: (repo, env, purpose) => call('vaultPlan', { repo, env, purpose }), keys: repo => call('vaultKeys', { repo }), environments: () => call('vaultEnvironments'), inventory: () => call('vaultInventory'), declare: entries => call('vaultDeclare', { entries }), fill: entries => call('vaultFill', { entries }), undefine: (entries, options) => call('vaultUndefine', { entries, on: options?.on }), targets: (repo, env) => call('vaultTargets', { repo, env }), place: (repo, key, place, from) => call('vaultPlace', { repo, key, place, from }), keep: (keys, options) => call('vaultKeep', { keys, on: options?.on, why: options?.why }), expect: (repo, entries) => call('vaultExpect', { repo, entries }), describe: () => call('vaultDescribe'), compare: entries => call('vaultCompare', { entries }), update: entries => call('vaultUpdate', { entries }) },
      forge: { info: repo => call('forgeInfo', { repo }), keys: (repo, options) => call('forgeKeys', { repo, maxAge: options?.maxAge }), publish: (repo, env, keys, purpose) => call('forgePublish', { repo, env, keys, purpose }), remove: entries => call('forgeRemove', { entries }), check: (repo, options) => call('forgeCheck', { repo, maxAge: options?.maxAge }), apply: (repo, options) => call('forgeApply', { repo, keys: options?.keys, reset: options?.reset }), call: (repo, route, init) => call('forgeCall', { repo, route, ...(init || {}) }) },
      accounts: { list: repo => call('accountList',{repo}), add: repo => call('accountAdd', { repo }), select: (repo, id) => call('accountSelect', { repo, id }), rotate: id => call('accountRotate', { id }), remove: id => call('accountRemove', { id }), check: (repo, id) => call('accountCheck', { repo, id }), git: (repo, id, operation) => call('accountGit', { repo, id, operation }) },
      organization: { overview: (repo, names, refresh) => call('organizationOverview', { repo, names, refresh }), team: (repo, id) => call('organizationTeam', { repo, id }), change: (repo, change) => call('organizationChange', { repo, change }) },
      secrets: { get: key => call('secretGet', { key }), set: (key, value) => call('secretSet', { key, value }) },
      storage: { get: key => call('storageGet', { key }), set: (key, value) => call('storageSet', { key, value }) },
    };
    const value = await fn(msg.args || {}, corral);
    process.send({ type: 'result', value: value === undefined ? null : JSON.parse(JSON.stringify(value)) });
  } catch (e) {
    process.send({ type: 'error', message: e?.message || String(e) });
  }
});
