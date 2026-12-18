// MONOPAN's proportional print loses its narrow counters in the 5 x 7
// reader. Compare both words at a larger scale, only when the band has
// the distinctive wide gap between them. Build the references once from
// the same strokes as the border renderer.
import { rasterizeEdgeGlyph } from './edgeGlyphs.js';
import { edgeMarkingStyle } from './edgeMarkingStyles.js';

const CAP = 24;
const style = edgeMarkingStyle('leicaMonopan');
const print = style.elements.find(element => element.kind === 'text');
const references = new Map();

function reference(text) {
  if (references.has(text)) return references.get(text);
  const letters = [];
  let x = 0;
  for (const char of text) {
    if (char === ' ') { x += (print.wordSpace - print.tracking) * CAP; continue; }
    const glyph = rasterizeEdgeGlyph(print.glyphs, char, { capPx: CAP, stroke: print.stroke });
    letters.push({ glyph, left: Math.round(x) });
    x += glyph.advance + print.tracking * CAP;
  }
  const width = Math.round(x - print.tracking * CAP);
  const data = new Float32Array(width * CAP);
  for (const { glyph, left } of letters) {
    for (let y = 0; y < CAP; y++) {
      for (let i = 0; i < glyph.width - 2 && left + i < width; i++) {
        data[y * width + left + i] = glyph.mask[(y + glyph.originY) * glyph.width + glyph.originX + i];
      }
    }
  }
  references.set(text, { width, data });
  return references.get(text);
}

export function readMonopanPrint(ink, { cols, values }, polarity, top, height, correlate) {
  if (height < 14 || cols < height * 12) return null;
  // Dust above or below the letters can extend a line by several rows.
  const minimum = 1.5 * height;
  const printed = y => {
    let n = 0;
    for (let x = 0; x < cols; x++) n += ink[y * cols + x];
    return n > minimum;
  };
  const end = top + height;
  while (top < end && !printed(top)) top++;
  height = end - top;
  while (height && !printed(top + height - 1)) height--;
  if (height < 14) return null;
  const spans = [];
  for (let x = 0; x < cols; x++) {
    let count = 0;
    for (let y = top; y < top + height; y++) count += ink[y * cols + x];
    if (count < height * 0.16) continue;
    const last = spans.at(-1);
    if (!last || x - last.end > height * 0.6) spans.push({ start: x, end: x + 1 });
    else last.end = x + 1;
  }
  const length = span => (span.end - span.start) / height;
  for (let i = 1; i < spans.length; i++) {
    const a = spans[i - 1], b = spans[i];
    const gap = (b.start - a.end) / height;
    if (gap < 3.2 || gap > 5.2) continue;
    const reverse = length(a) > length(b);
    const [brand, stock] = reverse ? [b, a] : [a, b];
    if (Math.abs(length(brand) - 3.35) > 0.7 || Math.abs(length(stock) - 7.5) > 1.4) continue;
    // Use the mask for locating the words only. Correlate grey levels
    // directly so a soft, small print retains its strokes and counters.
    const score = (span, text, upsideDown) => {
      const template = reference(text);
      const sampled = new Float32Array(template.data.length);
      let best = 0;
      // Account for the ink spreading slightly beyond the type box.
      for (const offset of [0, -0.04, 0.04]) {
        for (let y = 0; y < CAP; y++) {
          const row = Math.floor(((upsideDown ? CAP - 1 - y : y) + 0.5) * height / CAP);
          for (let x = 0; x < template.width; x++) {
            const col = Math.floor((x + 0.5) * (span.end - span.start) / template.width + offset * height);
            const source = reverse ? span.end - 1 - col : span.start + col;
            const pixel = (top + row) * cols + Math.max(0, Math.min(cols - 1, source));
            sampled[y * template.width + x] = polarity * values[pixel];
          }
        }
        best = Math.max(best, correlate(sampled, template.data));
      }
      return best;
    };
    for (const upsideDown of [false, true]) {
      const maker = score(brand, style.brand, upsideDown);
      if (maker < 0.60) continue;
      const film = score(stock, style.text.slice(style.brand.length + 1), upsideDown);
      if (film >= 0.60) return { filmName: style.text, mirrorDetected: reverse !== upsideDown, confidence: (maker + film) / 2 };
    }
  }
  return null;
}
