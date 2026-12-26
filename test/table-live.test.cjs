'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../media/corral.js'), 'utf8');
const again = source.slice(source.indexOf('  const again = () => {'), source.indexOf('  setInterval(again, 5000);'));

/** The page at a given second, with the table given; the commands it ran. */
function at(table, { hidden = false, dialog = null, field = 'BODY' } = {}) {
  const ran = [], clock = { now: 1000 }, S = { table };
  const run = vm.runInNewContext(again + '\nagain', {
    S, Math, Number, Date: { now: () => clock.now }, tableAction: (tv, a) => ran.push(a.command),
    document: { visibilityState: hidden ? 'hidden' : 'visible', querySelector: () => dialog, activeElement: { tagName: field } },
  });
  return { ran, tick: (seconds) => { clock.now += seconds * 1000; run(); } };
}
const live = (extra = {}) => ({ title: 'x', every: 60, again: { command: 'activity' }, ...extra });

test('a live table is read again after its time, once each time', () => {
  const p = at(live());
  p.tick(0); p.tick(59);
  assert.deepEqual(p.ran, []);
  p.tick(1); p.tick(5);
  assert.deepEqual(p.ran, ['activity']);
  p.tick(60);
  assert.equal(p.ran.length, 2);
});

test('never faster than 30 seconds, whatever the plugin asks', () => {
  const p = at(live({ every: 1 }));
  p.tick(0); p.tick(29);
  assert.equal(p.ran.length, 0);
});

test('left alone when hidden, busy, in use, or not live', () => {
  for (const [table, page] of [[live(), { hidden: true }], [live(), { dialog: {} }], [live(), { field: 'INPUT' }], [live({ busy: true })], [live({ sel: new Set(['a']) })], [{ title: 'x' }], [null]]) {
    const p = at(table, page);
    p.tick(0); p.tick(600);
    assert.deepEqual(p.ran, []);
  }
});
