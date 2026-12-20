'use strict';

const fs = require('node:fs/promises');
const { safeDestination } = require('./migration.cjs');

const ignored = /(?:^|\/)(?:node_modules|vendor|dist|build|coverage|[.]git)(?:\/|$)/;
const ignoredFile = /(?:^|\/)(?:package-lock[.]json|pnpm-lock[.]yaml|yarn[.]lock|Cargo[.]lock|[.]secrets[.]baseline)$/;
const credential = new Set(['token', 'jwt', 'cloud-key', 'private-key', 'url-credentials']);
const MAX_FILE = 512 * 1024;

async function scanTrackedFiles(root, files) {
  const { findLeaks } = await import('../services/docs-core.mjs');
  const findings = [];
  let checked = 0;
  let skipped = 0;
  for (const file of new Set(files)) {
    if (ignored.test(file) || ignoredFile.test(file)) { skipped++; continue; }
    try {
      const target = await safeDestination(root, file);
      const stat = await fs.lstat(target);
      if (!stat.isFile() || stat.size > MAX_FILE) { skipped++; continue; }
      const content = await fs.readFile(target);
      if (content.length > MAX_FILE || content.includes(0)) { skipped++; continue; }
      checked++;
      const kinds = findLeaks(content.toString('utf8'), 'internal').filter(kind => credential.has(kind));
      if (kinds.length) findings.push({ name: file, detail: kinds.join(', '), ok: false });
    } catch { skipped++; }
  }
  return { findings, checked, skipped };
}

module.exports = { scanTrackedFiles };
