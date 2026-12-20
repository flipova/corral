'use strict';

const { command } = require('./git.cjs');

const unitPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,120}\.service$/;
const transitions = new Set(['start', 'stop', 'restart']);

async function runnerService(units, unit, action, run = command) {
  if (!Array.isArray(units) || !units.includes(unit) || !unitPattern.test(unit)) {
    throw Error('Select a runner service configured in your VS Code user settings.');
  }
  const base = ['--user', '--no-pager', '--no-ask-password'];
  if (transitions.has(action)) await run('systemctl', undefined, [...base, action, unit]);
  else if (action !== 'status') throw Error('Unknown service action.');
  const result = await run('systemctl', undefined, [
    ...base, 'show', '--property=LoadState,ActiveState,SubState', unit,
  ]);
  return Object.fromEntries(result.split('\n').map(line => {
    const index = line.indexOf('=');
    return [line.slice(0, index), line.slice(index + 1)];
  }));
}

function localLabels(value) {
  try {
    const labels = JSON.parse(value);
    return Array.isArray(labels) && labels.every(label => typeof label === 'string') &&
      labels.some(label => label.toLowerCase() === 'self-hosted') ? labels.map(label => label.toLowerCase()) : [];
  } catch { return []; }
}

function sameRouting(a, b) {
  if (a === b) return true;
  try { return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b)); } catch { return false; }
}

function planTransition(config, current, runners) {
  if (!sameRouting(current, config.preferred) && !sameRouting(current, config.hosted)) {
    return { type: 'stop', reason: 'Runner routing changed outside Corral.' };
  }
  const want = localLabels(config.preferred);
  if (!want.length || !Array.isArray(runners)) throw Error('Runner status is unavailable.');
  const online = runners.some(runner => runner.status === 'online' &&
    want.every(label => runner.labels?.some(actual => actual.toLowerCase() === label)));
  if (sameRouting(current, config.preferred) && !online) return { type: 'switch', value: config.hosted };
  if (sameRouting(current, config.hosted) && online) return { type: 'restore', value: config.preferred };
  return { type: 'steady' };
}

async function observe(config, io) {
  const state = config.state || {};
  const current = await io.readRouting();
  if (sameRouting(current, config.hosted) && !state.fallback && state.pending !== 'switch') {
    return { type: 'stop', reason: 'Hosted routing was set outside Corral.' };
  }
  const fallback = Boolean(state.fallback || (state.pending === 'switch' && sameRouting(current, config.hosted)));
  const action = planTransition(config, current, await io.readRunners());
  if (action.type === 'stop') return action;
  if (action.type === 'steady') {
    await io.saveState({ fallback: sameRouting(current, config.hosted) });
    return action;
  }
  if (state.pending !== action.type && state.observed !== action.type) {
    await io.saveState({ fallback, observed: action.type });
    return { type: 'waiting' };
  }
  await io.authorize(action);
  await io.saveState({ fallback, pending: action.type });
  if (!sameRouting(await io.readRouting(), current)) {
    return { type: 'stop', reason: 'Runner routing changed during verification.' };
  }
  await io.writeRouting(action.value);
  await io.saveState({ fallback: action.type === 'switch' });
  return action;
}

module.exports = { runnerService, planTransition, observe, localLabels, unitPattern };
