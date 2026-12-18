// node gl.mjs set char capPx stroke widthScale out.pgm : one glyph mask (P5, 0..255)
import fs from 'node:fs';
const { rasterizeEdgeGlyph } = await import(new URL('../../negative2positive/src/analysis/edgeGlyphs.js', import.meta.url));
const [set, ch, cap, stroke, ws, out] = process.argv.slice(2);
const g = rasterizeEdgeGlyph(set, ch, { capPx: +cap, stroke: +stroke, widthScale: +ws });
const px = Buffer.from(Array.from(g.mask, (v) => Math.round(v * 255)));
fs.writeFileSync(out, Buffer.concat([Buffer.from(`P5 ${g.width} ${g.height} 255\n`), px]));
