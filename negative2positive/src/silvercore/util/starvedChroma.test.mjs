// Chroma noise of a starved channel (starvedChroma.js): red and blue follow
// green where they share its structure; green is not touched.
import assert from 'node:assert/strict';
import { quietStarvedChroma, starvedChromaStep } from './starvedChroma.js';

let seed = 11;
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const gauss = () => { let s = 0; for (let i = 0; i < 6; i++) s += random(); return (s - 3) * Math.SQRT2; };

// A negative-like plane: a picture all three channels share (an edge, a
// gradient, a patch whose colour differs), green with a little grain, blue
// and red low on the scale with strong noise of their own.
function plane(width, height, { noise = true } = {}) {
  const data = new Uint16Array(width * height * 4);
  const clean = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4; const c = (y * width + x) * 3;
    let level = 0.25 + 0.2 * (x / width);
    if (x > width * 0.5) level *= 0.45;
    let r = level * 1.9, g = level, b = level * 0.3;
    // A patch of another colour, with an edge in green too.
    if (x > width * 0.15 && x < width * 0.35 && y > height * 0.3 && y < height * 0.7) { g *= 0.7; b *= 1.6; }
    clean[c] = r; clean[c + 1] = g; clean[c + 2] = b;
    const grain = noise ? 1 + 0.02 * gauss() : 1;
    data[o] = Math.min(65535, Math.max(0, r * grain * (noise ? 1 + 0.06 * gauss() : 1) * 65535));
    data[o + 1] = Math.min(65535, Math.max(0, g * grain * 65535));
    data[o + 2] = Math.min(65535, Math.max(0, b * grain * (noise ? 1 + 0.3 * gauss() : 1) * 65535));
    data[o + 3] = 65535;
  }
  return { image: { width, height, data }, clean };
}
// Root mean square error of a channel's log against the clean picture, away from the edges' own pixels.
function error(image, clean, channel) {
  let sum = 0; let count = 0;
  for (let i = 0; i < image.width * image.height; i++) {
    const d = Math.log(Math.max(image.data[i * 4 + channel], 16) / 65535) - Math.log(clean[i * 3 + channel]);
    sum += d * d; count++;
  }
  return Math.sqrt(sum / count);
}

for (const width of [640, 2400, 4800]) {
  const height = Math.round(width * 0.66);
  const { image, clean } = plane(width, height);
  const green = Float64Array.from({ length: width * height }, (_, i) => image.data[i * 4 + 1]);
  const before = { r: error(image, clean, 0), b: error(image, clean, 2) };
  assert.equal(quietStarvedChroma(image), image, 'in place');
  const after = { r: error(image, clean, 0), b: error(image, clean, 2) };
  assert.ok(after.b < before.b * 0.35, `blue's noise goes at ${width} px (${before.b.toFixed(3)} -> ${after.b.toFixed(3)})`);
  assert.ok(after.r < before.r * 0.8, `red's noise goes at ${width} px (${before.r.toFixed(3)} -> ${after.r.toFixed(3)})`);
  for (let i = 0; i < width * height; i++) {
    if (image.data[i * 4 + 1] !== green[i]) assert.fail('green is not touched');
    if (image.data[i * 4 + 3] !== 65535) assert.fail('alpha is not touched');
  }
  // The patch keeps its colour: blue over green there against beside it.
  const ratio = (x, y) => { let b = 0, g = 0; for (let yy = y - 6; yy <= y + 6; yy++) for (let xx = x - 6; xx <= x + 6; xx++) { b += image.data[(yy * width + xx) * 4 + 2]; g += image.data[(yy * width + xx) * 4 + 1]; } return b / g; };
  const inside = ratio(Math.round(width * 0.25), Math.round(height * 0.5)); const outside = ratio(Math.round(width * 0.42), Math.round(height * 0.5));
  assert.ok(Math.abs(inside / outside - 1.6 / 0.7) < 0.2, `a colour of its own is kept (${(inside / outside).toFixed(2)} for ${(1.6 / 0.7).toFixed(2)})`);
}

// A clean picture stays what it is, edges included.
{
  const { image, clean } = plane(1200, 800, { noise: false });
  quietStarvedChroma(image);
  assert.ok(error(image, clean, 2) < 0.03 && error(image, clean, 0) < 0.03, 'nothing is invented on a clean plane');
}
// The grid: a quarter at full size, a half at half size, none on small planes.
assert.deepEqual([9536, 4768, 2400, 800].map(starvedChromaStep), [4, 2, 1, 1]);
// A plane too small for a window is left alone.
{
  const data = new Uint16Array(8 * 8 * 4).fill(1234); const copy = data.slice();
  quietStarvedChroma({ width: 8, height: 8, data });
  assert.deepEqual(data, copy);
}

console.log('starvedChroma: red and blue follow green, green untouched, colours and edges kept');
