'use strict';
/**
 * libsodium's crypto_box_seal, without a dependency: what GitHub asks for a secret value (sealed with the repository's
 * public key). X25519 comes from node:crypto; BLAKE2b-192, HSalsa20, XSalsa20 and Poly1305 are written here, small and
 * slow on purpose (secrets are a few hundred bytes). Checked against libsodium in test/forge.test.cjs.
 *
 * sealed = ephemeral_pk(32) || box(message, nonce = blake2b-192(ephemeral_pk || recipient_pk), ephemeral_sk, recipient_pk)
 */
const crypto = require('node:crypto');

// ---- BLAKE2b (RFC 7693), BigInt words ---------------------------------------------------------------------------------
const M64 = (1n << 64n) - 1n;
const IV = [0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n, 0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n];
const SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4], [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13], [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11], [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5], [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];
const rotr64 = (x, n) => ((x >> BigInt(n)) | (x << BigInt(64 - n))) & M64;
const le64 = (b, o) => { let v = 0n; for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[o + i]); return v; };

function blake2b(input, outlen) {
  const h = IV.slice();
  h[0] ^= 0x01010000n ^ BigInt(outlen);
  const blocks = Math.max(1, Math.ceil(input.length / 128));
  for (let b = 0; b < blocks; b++) {
    const block = new Uint8Array(128);
    block.set(input.subarray(b * 128, b * 128 + 128));
    const m = Array.from({ length: 16 }, (_, i) => le64(block, i * 8));
    const last = b === blocks - 1;
    const t = BigInt(last ? input.length : (b + 1) * 128);
    const v = [...h, ...IV];
    v[12] ^= t & M64;
    if (last) v[14] ^= M64;
    const G = (a, bb, c, d, x, y) => {
      v[a] = (v[a] + v[bb] + x) & M64; v[d] = rotr64(v[d] ^ v[a], 32);
      v[c] = (v[c] + v[d]) & M64; v[bb] = rotr64(v[bb] ^ v[c], 24);
      v[a] = (v[a] + v[bb] + y) & M64; v[d] = rotr64(v[d] ^ v[a], 16);
      v[c] = (v[c] + v[d]) & M64; v[bb] = rotr64(v[bb] ^ v[c], 63);
    };
    for (let r = 0; r < 12; r++) {
      const s = SIGMA[r % 10];
      G(0, 4, 8, 12, m[s[0]], m[s[1]]); G(1, 5, 9, 13, m[s[2]], m[s[3]]); G(2, 6, 10, 14, m[s[4]], m[s[5]]); G(3, 7, 11, 15, m[s[6]], m[s[7]]);
      G(0, 5, 10, 15, m[s[8]], m[s[9]]); G(1, 6, 11, 12, m[s[10]], m[s[11]]); G(2, 7, 8, 13, m[s[12]], m[s[13]]); G(3, 4, 9, 14, m[s[14]], m[s[15]]);
    }
    for (let i = 0; i < 8; i++) h[i] ^= v[i] ^ v[i + 8];
  }
  const out = new Uint8Array(64);
  h.forEach((w, i) => { for (let j = 0; j < 8; j++) out[i * 8 + j] = Number((w >> BigInt(8 * j)) & 0xffn); });
  return out.subarray(0, outlen);
}

// ---- Salsa20 family ----------------------------------------------------------------------------------------------------
const rotl = (x, n) => ((x << n) | (x >>> (32 - n))) >>> 0;
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const SIGMA32 = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574];

function rounds(x) {
  for (let i = 0; i < 20; i += 2) {
    x[4] ^= rotl((x[0] + x[12]) >>> 0, 7); x[8] ^= rotl((x[4] + x[0]) >>> 0, 9); x[12] ^= rotl((x[8] + x[4]) >>> 0, 13); x[0] ^= rotl((x[12] + x[8]) >>> 0, 18);
    x[9] ^= rotl((x[5] + x[1]) >>> 0, 7); x[13] ^= rotl((x[9] + x[5]) >>> 0, 9); x[1] ^= rotl((x[13] + x[9]) >>> 0, 13); x[5] ^= rotl((x[1] + x[13]) >>> 0, 18);
    x[14] ^= rotl((x[10] + x[6]) >>> 0, 7); x[2] ^= rotl((x[14] + x[10]) >>> 0, 9); x[6] ^= rotl((x[2] + x[14]) >>> 0, 13); x[10] ^= rotl((x[6] + x[2]) >>> 0, 18);
    x[3] ^= rotl((x[15] + x[11]) >>> 0, 7); x[7] ^= rotl((x[3] + x[15]) >>> 0, 9); x[11] ^= rotl((x[7] + x[3]) >>> 0, 13); x[15] ^= rotl((x[11] + x[7]) >>> 0, 18);
    x[1] ^= rotl((x[0] + x[3]) >>> 0, 7); x[2] ^= rotl((x[1] + x[0]) >>> 0, 9); x[3] ^= rotl((x[2] + x[1]) >>> 0, 13); x[0] ^= rotl((x[3] + x[2]) >>> 0, 18);
    x[6] ^= rotl((x[5] + x[4]) >>> 0, 7); x[7] ^= rotl((x[6] + x[5]) >>> 0, 9); x[4] ^= rotl((x[7] + x[6]) >>> 0, 13); x[5] ^= rotl((x[4] + x[7]) >>> 0, 18);
    x[11] ^= rotl((x[10] + x[9]) >>> 0, 7); x[8] ^= rotl((x[11] + x[10]) >>> 0, 9); x[9] ^= rotl((x[8] + x[11]) >>> 0, 13); x[10] ^= rotl((x[9] + x[8]) >>> 0, 18);
    x[12] ^= rotl((x[15] + x[14]) >>> 0, 7); x[13] ^= rotl((x[12] + x[15]) >>> 0, 9); x[14] ^= rotl((x[13] + x[12]) >>> 0, 13); x[15] ^= rotl((x[14] + x[13]) >>> 0, 18);
  }
}
function state(key, n16) {
  return Uint32Array.from([SIGMA32[0], u32(key, 0), u32(key, 4), u32(key, 8), u32(key, 12), SIGMA32[1], u32(n16, 0), u32(n16, 4),
    u32(n16, 8), u32(n16, 12), SIGMA32[2], u32(key, 16), u32(key, 20), u32(key, 24), u32(key, 28), SIGMA32[3]]);
}
function hsalsa20(key, n16) {
  const x = state(key, n16);
  rounds(x);
  const out = new Uint8Array(32);
  [0, 5, 10, 15, 6, 7, 8, 9].forEach((i, j) => out.set([x[i] & 255, (x[i] >>> 8) & 255, (x[i] >>> 16) & 255, x[i] >>> 24], j * 4));
  return out;
}
/** Salsa20 keystream of `length` bytes for a 32-byte key and 8-byte nonce. */
function salsa20(key, n8, length) {
  const out = new Uint8Array(length);
  for (let counter = 0, at = 0; at < length; counter++, at += 64) {
    const n16 = new Uint8Array(16);
    n16.set(n8);
    new DataView(n16.buffer).setUint32(8, counter, true);
    const input = state(key, n16);
    const x = input.slice();
    rounds(x);
    for (let i = 0; i < 16 && at + i * 4 < length; i++) {
      const w = (x[i] + input[i]) >>> 0;
      for (let j = 0; j < 4 && at + i * 4 + j < length; j++) out[at + i * 4 + j] = (w >>> (8 * j)) & 255;
    }
  }
  return out;
}

// ---- Poly1305 ----------------------------------------------------------------------------------------------------------
function poly1305(key, msg) {
  const leNum = b => b.reduceRight((v, x) => (v << 8n) | BigInt(x), 0n);
  const r = leNum(key.subarray(0, 16)) & 0x0ffffffc0ffffffc0ffffffc0fffffffn;
  const s = leNum(key.subarray(16, 32));
  const p = (1n << 130n) - 5n;
  let acc = 0n;
  for (let i = 0; i < msg.length; i += 16) {
    const chunk = msg.subarray(i, i + 16);
    acc = ((acc + leNum(chunk) + (1n << BigInt(8 * chunk.length))) * r) % p;
  }
  acc = (acc + s) & ((1n << 128n) - 1n);
  const tag = new Uint8Array(16);
  for (let i = 0; i < 16; i++) tag[i] = Number((acc >> BigInt(8 * i)) & 0xffn);
  return tag;
}

// ---- crypto_box_seal ---------------------------------------------------------------------------------------------------
const b64url = b => Buffer.from(b).toString('base64url');
function x25519(secret, publicKey) {
  const privateKey = crypto.createPrivateKey({ key: { kty: 'OKP', crv: 'X25519', d: b64url(secret), x: b64url(publicOf(secret)) }, format: 'jwk' });
  const pub = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: b64url(publicKey) }, format: 'jwk' });
  return new Uint8Array(crypto.diffieHellman({ privateKey, publicKey: pub }));
}
function publicOf(secret) {
  const key = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), Buffer.from(secret)]), format: 'der', type: 'pkcs8' });
  return new Uint8Array(Buffer.from(key.export({ format: 'jwk' }).x, 'base64url'));
}

/** Seals `message` for `recipientPublicKey` (32 bytes, or base64). `ephemeralSecret` is for tests only. */
function seal(message, recipientPublicKey, ephemeralSecret = crypto.randomBytes(32)) {
  const pk = typeof recipientPublicKey === 'string' ? new Uint8Array(Buffer.from(recipientPublicKey, 'base64')) : new Uint8Array(recipientPublicKey);
  if (pk.length !== 32) throw Error('A sealing public key has 32 bytes.');
  const m = typeof message === 'string' ? new Uint8Array(Buffer.from(message, 'utf8')) : new Uint8Array(message);
  const esk = new Uint8Array(ephemeralSecret);
  const epk = publicOf(esk);
  const nonce = blake2b(Uint8Array.from([...epk, ...pk]), 24);
  const k = hsalsa20(x25519(esk, pk), new Uint8Array(16));
  const sub = hsalsa20(k, nonce.subarray(0, 16));
  const stream = salsa20(sub, nonce.subarray(16, 24), 32 + m.length);
  const c = m.map((b, i) => b ^ stream[32 + i]);
  const tag = poly1305(stream.subarray(0, 32), c);
  return Buffer.concat([epk, tag, c]);
}

module.exports = { seal, publicOf, blake2b, hsalsa20, salsa20, poly1305 };
