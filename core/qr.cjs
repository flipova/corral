'use strict';
/** A QR code (ISO 18004), bytes, correction level M, versions 1 to 10 (213 characters): enough for an address. No dependency. */
// per version: [correction codewords per block, blocks of the first group, data codewords in each, blocks of the second (one more codeword)]
const M = [, [10, 1, 16, 0], [16, 1, 28, 0], [26, 1, 44, 0], [18, 2, 32, 0], [24, 2, 43, 0], [16, 4, 27, 0], [18, 4, 31, 0], [22, 2, 38, 2], [22, 3, 36, 2], [26, 4, 43, 1]];
const ALIGN = [, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function correction(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) { const next = new Array(gen.length + 1).fill(0); gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= mul(g, EXP[i]); }); gen = next; }
  const rest = [...data, ...new Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = rest[i]; if (f) for (let j = 0; j < gen.length; j++) rest[i + j] ^= mul(gen[j], f); }
  return rest.slice(data.length);
}
const MASKS = [(r, c) => (r + c) % 2, r => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2, (r, c) => (r * c) % 2 + (r * c) % 3, (r, c) => ((r * c) % 2 + (r * c) % 3) % 2, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2];
const bch = (value, poly, bits) => { let v = value << bits; const top = Math.floor(Math.log2(poly)); while (v && Math.floor(Math.log2(v)) >= top) v ^= poly << (Math.floor(Math.log2(v)) - top); return (value << bits) | v; };

/** The code of a text: rows of booleans (true: dark), without its margin. */
function matrix(text) {
  const bytes = [...Buffer.from(String(text), 'utf8')];
  const room = v => M[v][1] * M[v][2] + M[v][3] * (M[v][2] + 1);
  const version = M.findIndex((m, v) => m && room(v) >= bytes.length + (v < 10 ? 2 : 3));
  if (version < 0) throw Error('Too long for a QR code.');
  // data: mode, length, bytes, end, padding
  let bits = '0100' + bytes.length.toString(2).padStart(version < 10 ? 8 : 16, '0') + bytes.map(b => b.toString(2).padStart(8, '0')).join('');
  const total = room(version) * 8;
  bits += '0'.repeat(Math.min(4, total - bits.length)); bits += '0'.repeat((8 - (bits.length % 8)) % 8);
  const words = bits.match(/.{8}/g).map(b => parseInt(b, 2));
  for (let i = 0; words.length < total / 8; i++) words.push(i % 2 ? 0x11 : 0xec);
  const [ec, n1, size, n2] = M[version], blocks = [];
  for (let i = 0, at = 0; i < n1 + n2; i++) { const len = size + (i >= n1 ? 1 : 0); const data = words.slice(at, at += len); blocks.push({ data, ec: correction(data, ec) }); }
  const out = [];
  for (let i = 0; i <= size; i++) for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
  for (let i = 0; i < ec; i++) for (const b of blocks) out.push(b.ec[i]);
  const stream = out.map(b => b.toString(2).padStart(8, '0')).join('');
  // the fixed patterns; null: free for the data
  const n = version * 4 + 17, grid = Array.from({ length: n }, () => new Array(n).fill(null));
  const put = (r, c, v) => { if (r >= 0 && c >= 0 && r < n && c < n) grid[r][c] = !!v; };
  for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]]) for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) put(r0 + r, c0 + c, r >= 0 && r <= 6 && c >= 0 && c <= 6 && (r % 6 === 0 || c % 6 === 0 || (r > 1 && r < 5 && c > 1 && c < 5)));
  for (const r of ALIGN[version]) for (const c of ALIGN[version]) if (grid[r][c] === null) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) put(r + y, c + x, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  for (let i = 8; i < n - 8; i++) { grid[6][i] ??= i % 2 === 0; grid[i][6] ??= i % 2 === 0; }
  const format = (g, mask) => {
    const f = bch(mask, 0x537, 10) ^ 0x5412; // level M is 00
    for (let i = 0; i < 15; i++) {
      const v = !!((f >> i) & 1);
      g[i < 6 ? i : i < 8 ? i + 1 : n - 15 + i][8] = v;
      g[8][i < 8 ? n - 1 - i : i < 9 ? 7 : 14 - i] = v;
    }
    g[n - 8][8] = true;
  };
  format(grid, 0); // its place is taken before the data
  if (version >= 7) { const v = bch(version, 0x1f25, 12); for (let i = 0; i < 18; i++) { const on = !!((v >> i) & 1); grid[Math.floor(i / 3)][n - 11 + (i % 3)] = on; grid[n - 11 + (i % 3)][Math.floor(i / 3)] = on; } }
  const free = [];
  for (let col = n - 1, up = true; col > 0; col -= 2, up = !up) { if (col === 6) col--; for (let i = 0; i < n; i++) for (const c of [col, col - 1]) { const r = up ? n - 1 - i : i; if (grid[r][c] === null) free.push([r, c]); } }
  let best = null;
  MASKS.forEach((mask, k) => {
    const g = grid.map(row => [...row]);
    free.forEach(([r, c], i) => { g[r][c] = (stream[i] === '1') !== (mask(r, c) === 0); });
    format(g, k);
    const score = penalty(g, n);
    if (!best || score < best.score) best = { score, g };
  });
  return best.g;
}
function penalty(g, n) {
  let p = 0, dark = 0;
  const lines = [...g, ...g.map((_, c) => g.map(row => row[c]))];
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= n; i++) { if (i < n && line[i] === line[i - 1]) run++; else { if (run >= 5) p += run - 2; run = 1; } }
    const s = line.map(Number).join('');
    for (const pattern of ['10111010000', '00001011101']) for (let i = s.indexOf(pattern); i >= 0; i = s.indexOf(pattern, i + 1)) p += 40;
  }
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { if (g[r][c]) dark++; if (r && c && g[r][c] === g[r - 1][c] && g[r][c] === g[r][c - 1] && g[r][c] === g[r - 1][c - 1]) p += 3; }
  return p + Math.floor(Math.abs(dark * 20 / (n * n) - 10)) * 10;
}
/** The drawing of the code, with its margin: one path, dark on white whatever the theme (what a camera reads best). */
function svgPath(text) {
  const g = matrix(text);
  return { size: g.length + 8, d: g.flatMap((row, r) => row.map((on, c) => (on ? 'M' + (c + 4) + ' ' + (r + 4) + 'h1v1h-1z' : ''))).join('') };
}
module.exports = { matrix, svgPath };
