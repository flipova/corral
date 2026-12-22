'use strict';
// Writes data/schemas/<kind>.schema.json from core/schemas.cjs (hover help and completion in the VS Code editor).
// `node scripts/json-schemas.cjs --check` fails when they are not up to date.
const fs = require('node:fs');
const path = require('node:path');
const { SCHEMAS, jsonSchema } = require('../core/schemas.cjs');
const dir = path.join(__dirname, '..', 'data', 'schemas');
let stale = 0;
for (const kind of Object.keys(SCHEMAS)) {
  const file = path.join(dir, kind + '.schema.json');
  const text = JSON.stringify(jsonSchema(kind), null, 2) + '\n';
  if (process.argv.includes('--check')) { if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) { stale++; console.error('stale: ' + file); } }
  else { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, text); }
}
process.exit(stale ? 1 : 0);
