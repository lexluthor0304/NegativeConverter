// A click on the photo while the dust found is shown: the place it means, whole.
import assert from 'node:assert/strict';
import { nearestMark, placesUnder, speckAt } from './dustClick.js';

let seed = 5;
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const noise = (sd) => sd * (random() + random() + random() + random() - 2) * 1.73;

// A picture with a gradient, grain and, to the right, twigs; `draw(x, y)` adds the dust.
function picture(width, height, draw, { grain = 3, twigs = false, tone = 90 } = {}) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let value = tone + 60 * x / width + noise(grain);
    if (twigs && x > width * 0.6 && (x + 2 * y) % 23 < 4) value -= 55;
    const i = (y * width + x) * 4, dust = draw(x, y);
    data[i] = value + dust; data[i + 1] = value * 0.95 + dust; data[i + 2] = value * 0.85 + dust; data[i + 3] = 255;
  }
  return { width, height, data };
}
const spot = (cx, cy, r, amount) => (x, y) => {
  const d = Math.hypot(x - cx, y - cy);
  return d <= r ? amount : d <= r + 1.5 ? amount * (1 - (d - r) / 1.5) : 0;
};
const covers = (raster, width, x, y) => {
  const { rect, brush } = raster;
  return x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height
    && brush[(y - rect.y) * rect.width + x - rect.x] > 0;
};
const area = (raster) => raster.brush.reduce((sum, value) => sum + (value ? 1 : 0), 0);

// Light or dark, small or large, hit squarely or a little beside: the whole speck and no more.
for (const [r, amount] of [[2, 90], [5, 70], [9, 45], [5, -60], [8, 25]]) {
  for (const [dx, dy] of [[0, 0], [3, -2], [-4, 3]]) {
    const image = picture(600, 400, spot(220, 180, r, amount));
    const found = speckAt(image, { x: 220 + dx, y: 180 + dy }, 12);
    assert.ok(found, `radius ${r}, ${amount}: found from ${dx},${dy}`);
    for (let a = 0; a < 12; a++) {
      const x = Math.round(220 + r * Math.cos(a * Math.PI / 6)), y = Math.round(180 + r * Math.sin(a * Math.PI / 6));
      assert.ok(covers(found, 600, x, y), `radius ${r}, ${amount}: covered to its rim`);
    }
    assert.ok(area(found) < Math.PI * (r + 5) ** 2, `radius ${r}, ${amount}: ${area(found)} px marked`);
  }
}

// A hair is followed along its length, without the grain around it.
{
  const hair = (x, y) => Math.abs(y - (200 + 14 * Math.sin(x / 25))) < 1.6 && x > 150 && x < 290 ? 80 : 0;
  const found = speckAt(picture(600, 400, hair), { x: 220, y: Math.round(200 + 14 * Math.sin(8.8)) }, 12);
  for (let x = 155; x < 286; x += 5) assert.ok(covers(found, 600, x, Math.round(200 + 14 * Math.sin(x / 25))), `the hair at ${x}`);
  assert.ok(area(found) < 140 * 12);
}

// Two specks close together: the one that was clicked.
{
  const both = (x, y) => Math.max(spot(200, 200, 4, 60)(x, y), spot(217, 200, 5, 110)(x, y));
  const found = speckAt(picture(600, 400, both), { x: 200, y: 200 }, 12);
  assert.ok(covers(found, 600, 200, 200) && !covers(found, 600, 217, 200));
}

// Between twigs a speck is told from them, and an even patch or plain grain holds none.
{
  const image = picture(600, 400, spot(500, 200, 5, 110), { twigs: true });
  const found = speckAt(image, { x: 501, y: 199 }, 12);
  assert.ok(covers(found, 600, 500, 200) && area(found) < 420, `${area(found)} px among twigs`);
  assert.equal(speckAt(picture(600, 400, () => 0), { x: 200, y: 200 }, 12), null, 'grain is no speck');
  assert.equal(speckAt(picture(600, 400, () => 0, { grain: 0 }), { x: 0, y: 399 }, 12), null);
  assert.equal(speckAt(image, { x: -3, y: 10 }, 12), null, 'outside the photo');
}

// At the photo's edge, and on a large photo shown small, where the grain is finer than a pixel of the screen.
{
  assert.ok(covers(speckAt(picture(600, 400, spot(2, 1, 4, 80)), { x: 3, y: 2 }, 12), 600, 0, 0));
  const found = speckAt(picture(2400, 1600, spot(1200, 800, 18, 40), { grain: 14 }), { x: 1210, y: 806 }, 48);
  for (const [x, y] of [[1200, 784], [1184, 800], [1216, 800], [1200, 816]]) assert.ok(covers(found, 2400, x, y));
  assert.ok(area(found) < Math.PI * 28 ** 2, `${area(found)} px`);
}

// A marked place is taken whole however little of it is touched; others stay.
{
  const width = 200, height = 120, mask = new Uint8Array(width * height);
  for (let x = 20; x < 120; x++) mask[60 * width + x] = mask[61 * width + x + 1] = 255;
  mask[10 * width + 10] = 9;
  const before = mask.slice();
  const touch = { rect: { x: 60, y: 58, width: 3, height: 3 }, brush: new Uint8Array(9).fill(255) };
  const whole = placesUnder(mask, width, height, touch);
  assert.deepEqual(mask, before, 'the map itself is only read');
  assert.deepEqual(whole.rect, { x: 20, y: 60, width: 101, height: 2 });
  assert.equal(area(whole), 200);
  assert.equal(placesUnder(mask, width, height, { rect: { x: 0, y: 100, width: 3, height: 3 }, brush: new Uint8Array(9).fill(255) }), null);
  assert.deepEqual(nearestMark(mask, width, height, { x: 10, y: 13 }, 3), { x: 10, y: 10 });
  assert.equal(nearestMark(mask, width, height, { x: 12, y: 13 }, 3), null, 'a disc, not a square');
  assert.equal(nearestMark(mask, width, height, { x: -5, y: -5 }, 3), null);
  assert.deepEqual(nearestMark(mask, width, height, { x: 14, y: 30 }, 60), { x: 10, y: 10 }, 'the nearer of two places');
}
console.log('dustClick.test.mjs passed');
