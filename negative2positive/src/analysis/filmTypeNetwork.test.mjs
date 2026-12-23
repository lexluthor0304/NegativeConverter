import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import UPNG from 'upng-js';
import { FILM_KINDS, judgeFrame } from './filmTypeEvidence.js';
import { filmTypeInput, filmTypeOdds, lookAt } from './filmTypeNetwork.js';

// Six photographs in the public domain (CC0, Wikimedia Commons: see docs/print-model.md),
// 120 x 80 px each, and the four kinds of film made from them here.
const WIDTH = 120, HEIGHT = 80;
const sheet = UPNG.decode(readFileSync(new URL('../../test-fixtures/six-photographs.png', import.meta.url)));
const pixels = new Uint8Array(UPNG.toRGBA8(sheet)[0]);
const photographs = Array.from({ length: 6 }, (_, n) => {
  const left = (n % 3) * WIDTH, top = Math.floor(n / 3) * HEIGHT, light = new Float64Array(WIDTH * HEIGHT * 3);
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) for (let c = 0; c < 3; c++) {
    const v = pixels[((top + y) * sheet.width + left + x) * 4 + c] / 255;
    light[(y * WIDTH + x) * 3 + c] = v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  }
  return light;
});
const coded = (light) => { const v = Math.min(1, Math.max(0, light)); return v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055; };

// A scan with a margin of `border` px around the picture; `film` turns the light of the scene
// (red, green, blue) into the light that comes through the film.
function scan(light, film, { border = 0, margin = [0, 0, 0], full = 255 } = {}) {
  const width = WIDTH + 2 * border, height = HEIGHT + 2 * border;
  const data = full > 255 ? new Uint16Array(width * height * 4) : new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = x - border, v = y - border, i = (y * width + x) * 4, at = (v * WIDTH + u) * 3;
    const through = u >= 0 && v >= 0 && u < WIDTH && v < HEIGHT ? film(light[at], light[at + 1], light[at + 2]) : margin;
    for (let c = 0; c < 3; c++) data[i + c] = Math.round(coded(through[c]) * full);
    data[i + 3] = full;
  }
  return { width, height, data };
}
const grey = (r, g, b) => .2126 * r + .7152 * g + .0722 * b;
// Density over the clear film, from the scene's light: about 0.6 for every factor of ten.
const density = (light) => .6 * Math.log10(1 + light / .012);
const FILMS = {
  color: (r, g, b) => [.62 * 10 ** -density(r), .2 * 10 ** -(1.05 * density(g)), .085 * 10 ** -(1.1 * density(b))],
  positive: (r, g, b) => [r, g, b],
  bw: (r, g, b) => { const through = .75 * 10 ** -(1.1 * density(grey(r, g, b))); return [through, through, through]; },
  bwPositive: (r, g, b) => { const v = grey(r, g, b); return [v, v, v]; }
};
const best = (odds) => FILM_KINDS[odds.indexOf(Math.max(...odds))];

for (const kind of FILM_KINDS) {
  const said = photographs.map((light) => filmTypeOdds(scan(light, FILMS[kind])));
  for (const odds of said) assert.ok(Math.abs(odds.reduce((sum, v) => sum + Math.exp(v), 0) - 1) < 1e-9, 'probabilities');
  // Black and white is the hard one: with nothing around the picture a negative can go either
  // way here, and how seldom reversal film is brought decides (judgeFrame).
  const kinds = kind !== 'bw' ? said.map(best)
    : said.map((odds) => judgeFrame({ filmType: 'bw', reason: 'monochrome', confidence: 'low', odds }).filmType);
  assert.deepEqual(kinds, photographs.map(() => kind));
  // Never one with a mask for a grey one, or the other way round.
  for (const odds of said) assert.equal(best(odds).startsWith('bw'), kind.startsWith('bw'), `${kind} taken for ${best(odds)}`);
}

const negative = scan(photographs[0], FILMS.color);
const close = (a, b, most, what) => a.forEach((v, k) => assert.ok(Math.abs(Math.exp(v) - Math.exp(b[k])) < most, `${what}: ${a} / ${b}`));
close(filmTypeOdds(scan(photographs[0], FILMS.color, { full: 65535 })), filmTypeOdds(negative), .02, '16 bits say the same as 8');
assert.deepEqual(filmTypeOdds(negative), filmTypeOdds(negative), 'nothing is kept from one frame to the next');

// Black film holder around the picture: the views of the middle still see it.
for (const [n, light] of photographs.entries()) {
  const held = filmTypeOdds(scan(light, FILMS.color, { border: 26 }));
  assert.equal(judgeFrame({ filmType: 'positive', reason: 'noMask', confidence: 'low', odds: held }).filmType, 'color', `photograph ${n + 1} in a holder`);
}

// What the network is given: the frame at 96 px, or its middle at 96 px, from -1 to 1, with
// two planes that say where a pixel is.
const marked = { width: 200, height: 100, data: new Uint8ClampedArray(200 * 100 * 4).fill(255) };
for (let y = 0; y < 100; y++) for (let x = 0; x < 200; x++) if (x < 20 || x >= 180 || y < 10 || y >= 90) marked.data.fill(0, (y * 200 + x) * 4, (y * 200 + x) * 4 + 3);
const whole = filmTypeInput(marked), middle = filmTypeInput(marked, .8);
assert.deepEqual([whole.width, whole.height, whole.input.length], [96, 48, 5 * 96 * 48]);
assert.equal(whole.input[0], -1, 'the margin');
assert.equal(whole.input[24 * 96 + 48], 1, 'the picture');
assert.ok(middle.input.subarray(0, 3 * middle.width * middle.height).every((v) => v === 1), 'the middle 80 % has no margin');
assert.deepEqual([...whole.input.subarray(3 * 96 * 48, 3 * 96 * 48 + 2), whole.input[4 * 96 * 48 - 1]], [-1, -1, 1], 'top to bottom');
assert.equal(whole.input[4 * 96 * 48], 1, 'the corner is at the edge');
assert.equal(lookAt(whole).length, FILM_KINDS.length);
const tiny = filmTypeOdds({ width: 3, height: 2, data: new Uint8ClampedArray(24).fill(128) });
assert.ok(tiny.every(Number.isFinite), 'a picture of a few pixels');
console.log('filmTypeNetwork: four kinds of film from six photographs, in a holder, at 8 and 16 bits');
