'use strict';
// The runner evaluates every ${{ }} of an action.yml, descriptions included, and a composite action only knows the
// github, inputs, env, runner, steps, job and strategy contexts: ${{ vars.X }} or ${{ secrets.X }} there fails the load.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'data', 'ci-lib');
const ALLOWED = /^(github|inputs|env|runner|steps|job|strategy|matrix)\b/;

test('ci-lib: the composite actions use only the contexts a composite action has', () => {
  const bad = [];
  for (const id of fs.readdirSync(root)) {
    const file = path.join(root, id, 'action.yml');
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/\$\{\{\s*!?\s*\(?\s*([a-zA-Z_]+)/g)) if (!ALLOWED.test(m[1]) && !/^(always|success|failure|cancelled|format|contains|startsWith|endsWith|fromJSON|toJSON|hashFiles|join)$/.test(m[1])) bad.push(id + ': ' + m[0]);
  }
  assert.deepEqual(bad, []);
});
