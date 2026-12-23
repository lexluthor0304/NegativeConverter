import assert from 'node:assert/strict';
import { hasClearGap } from './frameGap.js';

function seeded(seed) {
  return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// A length of 120 film in a holder: two pictures and the film between them. `gap`: its tone;
// `lightest`: the lightest tone in the pictures; `tilt`: columns the film leans over its height.
function strip({ width = 900, height = 600, gap = .72, lightest = .7, tilt = 4, upright = false, sixteen = false, space = .1, second = true } = {}) {
  const random = seeded(7), blocks = Array.from({ length: 400 }, random);
  const data = sixteen ? new Uint16Array(width * height * 4) : new Uint8ClampedArray(width * height * 4), full = sixteen ? 65535 : 255;
  const long = upright ? height : width, across = upright ? width : height;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const along = (upright ? y : x) + tilt * (upright ? x : y) / across, over = (upright ? x : y) / across;
    const u = along / long;
    let tone;
    if (over < .08) tone = .01;                                     // the holder
    else if (u > .55 && u < .55 + space) tone = gap;                // the film between
    else if (u >= .55 + space && !second) tone = .01;
    else tone = lightest * (.25 + .75 * blocks[(Math.floor(u * 28) * 13 + Math.floor(over * 13)) % 400]);
    const value = Math.max(0, tone + .012 * (random() - .5)) * full, i = (y * width + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = value; data[i + 3] = full;
  }
  return { width, height, data };
}

assert.equal(hasClearGap(strip()), true, 'clear film between two pictures');
assert.equal(hasClearGap(strip({ upright: true })), true, 'along a strip that stands upright');
assert.equal(hasClearGap(strip({ sixteen: true, width: 480, height: 320, tilt: 2 })), true);
assert.equal(hasClearGap(strip({ gap: .02 })), false, 'black film between two slides, or the bar of a holder');
assert.equal(hasClearGap(strip({ gap: .5, lightest: .95 })), false, 'a grey band: the pictures have lighter tones');
assert.equal(hasClearGap(strip({ second: false })), false, 'a light margin beside one picture: a print has that too');
assert.equal(hasClearGap(strip({ space: .4 })), false, 'too wide: a light table');
assert.equal(hasClearGap(strip({ gap: .3, lightest: .28 })), true, 'a dark scan');
assert.equal(hasClearGap(null), false);
assert.equal(hasClearGap({ width: 20, height: 20, data: new Uint8ClampedArray(1600) }), false);
console.log('frameGap: clear film between two pictures, lying or upright; not black film, a margin or a grey band');
