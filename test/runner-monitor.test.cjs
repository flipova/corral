const test = require('node:test');
const assert = require('node:assert/strict');
const { observe, runnerService } = require('../core/runner-monitor.cjs');

test('fallback requires consecutive observations and restores only its own hosted route', async () => {
  const config = { preferred: '["self-hosted","ci"]', hosted: '"ubuntu-latest"' };
  let route = config.preferred;
  let runners = [];
  const writes = [];
  const io = {
    readRouting: async () => route,
    readRunners: async () => runners,
    authorize: async () => {},
    saveState: async state => { config.state = state; },
    writeRouting: async value => { writes.push(value); route = value; },
  };
  assert.equal((await observe(config, io)).type, 'waiting');
  assert.equal((await observe(config, io)).type, 'switch');
  assert.deepEqual(writes, [config.hosted]);
  runners = [{ status: 'online', labels: ['self-hosted', 'CI'] }];
  assert.equal((await observe(config, io)).type, 'waiting');
  assert.equal((await observe(config, io)).type, 'restore');
  route = '"manual-runner"';
  assert.equal((await observe(config, io)).type, 'stop');
  route = config.hosted;
  assert.equal((await observe(config, io)).type, 'stop');
  assert.deepEqual(writes, [config.hosted, config.preferred]);
});

test('systemd actions are scoped to explicitly configured user services', async () => {
  const calls = [];
  const run = async (command, _directory, args) => {
    calls.push({ command, args });
    return 'LoadState=loaded\nActiveState=active\nSubState=running';
  };
  assert.equal((await runnerService(['actions.runner.service'], 'actions.runner.service', 'start', run)).ActiveState, 'active');
  assert.deepEqual(calls[0], { command: 'systemctl', args: ['--user', '--no-pager', '--no-ask-password', 'start', 'actions.runner.service'] });
  await assert.rejects(runnerService(['*.service'], '*.service', 'stop', run), /configured/);
  assert.equal(calls.length, 2);
});
