'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');

function auditLocation(file) {
  const url = new URL(file);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw Error('Use an HTTPS audit endpoint without credentials, query or fragment.');
  }
  return url;
}

function parseLegacyAudit(files, repository) {
  const rows = [];
  let previous;
  let truncated = false;
  const matching = new Set();
  for (const [file, text] of files) {
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      if (!line.trim()) continue;
      let body;
      let hash;
      try { ({ hash, ...body } = JSON.parse(line)); } catch {
        throw Error('Invalid audit record in ' + file + ' at line ' + (index + 1) + '.');
      }
      const valid = /^[a-f0-9]{64}$/.test(hash) && /^(genesis|[a-f0-9]{64})$/.test(body.prev);
      const verified = valid && createHash('sha256').update(body.prev + JSON.stringify(body)).digest('hex') === hash;
      if (!verified || (previous !== undefined && body.prev !== previous)) {
        throw Error('Broken legacy audit chain in ' + file + ' at line ' + (index + 1) + '.');
      }
      if (previous === undefined) truncated = body.prev !== 'genesis';
      previous = hash;
      const decision = Array.isArray(body.repos) && body.repos.some(name =>
        typeof name === 'string' && [repository, repository.split('/').at(-1)].includes(name));
      if (decision) matching.add(hash);
      if (!decision && !(body.cmd === 'result' && matching.has(body.of))) continue;
      if (!Number.isFinite(Date.parse(body.ts)) || typeof body.cmd !== 'string' || !/^[a-zA-Z0-9 /_-]{1,120}$/.test(body.cmd)) continue;
      rows.push({
        id: 'legacy:' + hash, at: body.ts, repository, operation: body.cmd,
        ...(typeof body.who === 'string' && /^[a-zA-Z0-9_.-]{1,100}$/.test(body.who) ? { actor: body.who } : {}),
        ...(['allowed', 'denied', 'approval-requested'].includes(body.decision) ? { decision: body.decision } : {}),
        ...(Number.isInteger(body.exit) ? { exit: body.exit } : {}),
      });
    }
  }
  return { rows, truncated };
}

function createAudit(directory, request = fetch) {
  const journal = path.join(directory, 'activity.jsonl');
  const checkpoints = path.join(directory, 'deliveries');
  async function record(repository, operation) {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const row = { id: randomUUID(), at: new Date().toISOString(), repository, operation };
    await fs.appendFile(journal, JSON.stringify(row) + '\n', { mode: 0o600 });
  }

  async function importLegacy(rows) {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const text = await fs.readFile(journal, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    const already = new Set(text.split('\n').filter(Boolean).map(line => JSON.parse(line).id));
    const incoming = [];
    for (const row of rows) {
      if (already.has(row.id)) continue;
      already.add(row.id);
      incoming.push(JSON.stringify(row));
    }
    if (incoming.length) await fs.appendFile(journal, incoming.join('\n') + '\n', { mode: 0o600 });
    return incoming.length;
  }

  async function publish(endpoint, token) {
    const url = auditLocation(endpoint);
    const text = await fs.readFile(journal, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    const records = text.split('\n').filter(Boolean).map(line => JSON.parse(line));
    const key = createHash('sha256').update(url.href).digest('hex');
    await fs.mkdir(checkpoints, { recursive: true, mode: 0o700 });
    const checkpoint = path.join(checkpoints, key);
    const prior = await fs.readFile(checkpoint, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    const offset = prior ? records.findIndex(record => record.id === prior) + 1 : 0;
    if (prior && offset === 0) throw Error('The saved audit checkpoint is missing from this journal.');
    const entries = records.slice(offset, offset + 500);
    if (!entries.length) return 0;
    const id = entries[0].id + ':' + entries.at(-1).id;
    const response = await request(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: {
        'Content-Type': 'application/json', 'Idempotency-Key': id,
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify({ entries }),
    });
    if (!response.ok) throw Error('Audit endpoint returned HTTP ' + response.status + '.');
    const temporary = checkpoint + '.' + randomUUID();
    try {
      await fs.writeFile(temporary, entries.at(-1).id, { mode: 0o600, flag: 'wx' });
      await fs.rename(temporary, checkpoint);
    } finally { await fs.rm(temporary, { force: true }); }
    return entries.length;
  }

  return { record, publish, importLegacy };
}

module.exports = { createAudit, auditLocation, parseLegacyAudit };
