'use strict';
/**
 * Line diff (longest common subsequence) with a unified output: what a document change looks like in its history.
 * Enough for documents (blocks of a few hundred lines); larger inputs fall back to "whole text replaced".
 */
function diffLines(a, b) {
  const x = String(a).split('\n'), y = String(b).split('\n');
  if (x.length * y.length > 4e6) return [...x.map(l => ({ op: '-', line: l })), ...y.map(l => ({ op: '+', line: l }))];
  const n = x.length, m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { out.push({ op: ' ', line: x[i] }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ op: '-', line: x[i++] });
    else out.push({ op: '+', line: y[j++] });
  }
  while (i < n) out.push({ op: '-', line: x[i++] });
  while (j < m) out.push({ op: '+', line: y[j++] });
  return out;
}

/** Unified diff text with `context` lines around each change ('' when nothing changed). */
function unified(a, b, context = 2) {
  const d = diffLines(a, b);
  if (!d.some(x => x.op !== ' ')) return '';
  const keep = new Array(d.length).fill(false);
  d.forEach((x, k) => { if (x.op !== ' ') for (let t = Math.max(0, k - context); t <= Math.min(d.length - 1, k + context); t++) keep[t] = true; });
  const out = [];
  let gap = false;
  d.forEach((x, k) => { if (keep[k]) { out.push(x.op + x.line); gap = false; } else if (!gap) { out.push('…'); gap = true; } });
  return out.join('\n');
}

/** How many lines were added and removed. */
function stats(a, b) {
  const d = diffLines(a, b);
  return { added: d.filter(x => x.op === '+').length, removed: d.filter(x => x.op === '-').length };
}

module.exports = { diffLines, unified, stats };
