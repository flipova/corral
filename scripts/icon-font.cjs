'use strict';
/*
 * Rebuilds media/corral-icons.woff (the $(corral-mark) glyph of the status bar) from media/corral.svg.
 * Needs, outside the extension: npm i --no-save svgicons2svgfont@12 svg2ttf ttf2woff
 */
const fs = require('node:fs');
const path = require('node:path');
const m = require('svgicons2svgfont');
const svg2ttf = require('svg2ttf');
const ttf2woff = require('ttf2woff');
const Stream = m.SVGIcons2SVGFontStream || m.default || m;
const media = path.join(__dirname, '..', 'media');
const font = new Stream({ fontName: 'corral-icons', normalize: true, fontHeight: 1000, log: () => {} });
let out = '';
font.on('data', d => { out += d; }).on('end', () => {
  const woff = ttf2woff(new Uint8Array(svg2ttf(out, {}).buffer));
  fs.writeFileSync(path.join(media, 'corral-icons.woff'), Buffer.from(woff.buffer));
  console.log('media/corral-icons.woff written');
});
const glyph = fs.createReadStream(path.join(media, 'corral.svg'));
glyph.metadata = { unicode: ['\uE000'], name: 'corral-mark' };
font.write(glyph);
font.end();
