'use strict';
/**
 * A certificate of this computer for the same Wi-Fi: X.509 v3, ECDSA P-256, signed by itself, for the addresses given.
 * The phone warns once, as no authority vouches for it; what travels is encrypted. No dependency, no openssl.
 */
const crypto = require('node:crypto');
const len = n => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]));
const tlv = (tag, ...parts) => { const body = Buffer.concat(parts.map(p => Buffer.from(p))); return Buffer.concat([Buffer.from([tag]), len(body.length), body]); };
const seq = (...p) => tlv(0x30, ...p);
const oid = text => { const [a, b, ...rest] = text.split('.').map(Number); return tlv(0x06, [a * 40 + b, ...rest.flatMap(n => { const out = [n & 127]; for (n = Math.floor(n / 128); n; n = Math.floor(n / 128)) out.unshift((n & 127) | 128); return out; })]); };
const time = d => tlv(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
const ext = (id, critical, value) => seq(oid(id), ...(critical ? [tlv(0x01, [0xff])] : []), tlv(0x04, value));

function selfSigned(ips, { name = 'Corral', days = 800, now = new Date() } = {}) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const algorithm = seq(oid('1.2.840.10045.4.3.2'));
  const who = seq(tlv(0x31, seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from(name)))));
  const names = [tlv(0x82, Buffer.from('localhost')), ...['127.0.0.1', ...ips].map(ip => tlv(0x87, ip.split('.').map(Number)))];
  const serial = crypto.randomBytes(16); serial[0] = (serial[0] & 0x7f) | 1;
  const body = seq(tlv(0xa0, tlv(0x02, [2])), tlv(0x02, serial), algorithm, who, seq(time(new Date(+now - 86400000)), time(new Date(+now + days * 86400000))), who,
    publicKey.export({ type: 'spki', format: 'der' }),
    tlv(0xa3, seq(ext('2.5.29.17', false, seq(...names)), ext('2.5.29.19', true, seq()), ext('2.5.29.15', true, tlv(0x03, [7, 0x80])), ext('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'))))));
  const signature = crypto.sign('sha256', body, privateKey);
  const der = seq(body, algorithm, tlv(0x03, [0], signature));
  return { cert: '-----BEGIN CERTIFICATE-----\n' + der.toString('base64').match(/.{1,64}/g).join('\n') + '\n-----END CERTIFICATE-----\n', key: privateKey.export({ type: 'pkcs8', format: 'pem' }), ips };
}
module.exports = { selfSigned };
