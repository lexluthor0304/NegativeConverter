import assert from 'node:assert/strict';
import { pictureGoesOn, showsSurround } from './scanSurround.js';

// Scans drawn from what lies at a point: `picture` inside a rectangle that may lie at an
// angle, `around` outside it.
const noise = (x, y) => (((x * 73856093) ^ (y * 19349663)) >>> 0) % 17 / 17 - 0.5;
const scene = (x, y, w, h) => [
  120 + 90 * Math.sin(x / w * 9 + y / h * 4), 110 + 80 * Math.sin(x / w * 5 - y / h * 7), 100 + 70 * Math.cos(x / w * 6 + y / h * 5),
].map((v) => v + 12 * noise(x, y));
function scan({ width = 600, height = 400, sample = 8, picture = scene, around = null, inset = 0, angle = 0 }) {
  const full = sample === 16 ? 257 : 1;
  const data = new (sample === 16 ? Uint16Array : Uint8ClampedArray)(width * height * 4);
  const cos = Math.cos(angle * Math.PI / 180), sin = Math.sin(angle * Math.PI / 180);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dx = x - width / 2, dy = y - height / 2;
    const inside = !around || (Math.abs(dx * cos + dy * sin) < width / 2 - inset && Math.abs(dy * cos - dx * sin) < height / 2 - inset);
    const colour = inside ? picture(x, y, width, height) : around(x, y, width, height);
    data.set([...colour.map((v) => Math.max(0, Math.min(255, v)) * full), 255 * full], (y * width + x) * 4);
  }
  return { data, width, height };
}
const flat = (...rgb) => (x, y) => rgb.map((v) => v + 5 * noise(y, x));

assert.equal(showsSurround(scan({})), false, 'a scan that is all picture');
assert.equal(showsSurround(scan({ sample: 16 })), false);
for (const [name, around] of [['a holder', flat(9, 8, 8)], ['the light table', flat(252, 252, 252)], ['a mask of film', flat(214, 138, 88)], ['paper', flat(240, 238, 232)]]) {
  assert.equal(showsSurround(scan({ around, inset: 24 })), true, name);
  assert.equal(showsSurround(scan({ around, inset: 30, angle: 1.5 })), true, `${name}, the film at an angle`);
  assert.equal(showsSurround(scan({ around, inset: 24, sample: 16 })), true, `${name}, 16 bits`);
}
// On two sides only: the holder shows above and below.
assert.equal(showsSurround(scan({ picture: (x, y, w, h) => (y < 20 || y >= h - 22 ? [6, 6, 6] : scene(x, y, w, h)) })), true, 'bands above and below');

// What a picture does by itself.
const sky = (x, y, w, h) => (y < h * 0.3 ? [190, 214, 240] : scene(x, y, w, h));
assert.equal(showsSurround(scan({ picture: sky })), false, 'a sky over a level horizon');
const night = (x, y, w, h) => { const far = Math.hypot(x / w - 0.5 + 0.1 * Math.sin(y / 23), y / h - 0.5 + 0.1 * Math.cos(x / 31)); return far < 0.3 ? scene(x, y, w, h) : [7, 7, 9]; };
assert.equal(showsSurround(scan({ picture: night })), false, 'a light in the night, black to all four sides');
assert.equal(showsSurround(scan({ picture: flat(130, 130, 130) })), false, 'one tone all over');

// Film to the edge of the scan: a row of perforations along it.
const film = (x, y, w, h) => { const row = y < 40 ? y : h - 1 - y; const hole = row > 10 && row < 34 && x % 60 > 16 && x % 60 < 42; return row >= 40 ? scene(x, y, w, h) : hole ? [250, 250, 250] : [30, 24, 20]; };
assert.equal(showsSurround(scan({ picture: film })), true, 'a strip of film');
const windows = (x, y, w, h) => (y > 10 && y < 34 && [30, 96, 210, 333, 505].some((from) => x > from && x < from + 26) ? [250, 250, 250] : scene(x, y, w, h).map((v) => v * 0.4));
assert.equal(showsSurround(scan({ picture: windows })), false, 'lit windows at uneven distances');

// A frame that was found is the picture's when film, light or the holder lies around it, and a
// window or a poster in the picture when the picture goes on there.
{
  const box = (l, t, r, b) => [{ x: l, y: t }, { x: r, y: t }, { x: r, y: b }, { x: l, y: b }];
  const dense = (x, y) => [95, 55, 30].map((v) => v + 90 * Math.abs(Math.sin(x / 37 + y / 53)) * noise(x, y));
  const beside = (around) => scan({ picture: (x, y, w, h) => (x >= 120 && x < 480 && y >= 80 && y < 320 ? dense(x, y) : around(x, y, w, h)) });
  const frame = box(120, 80, 480, 320);
  for (const [name, around] of [['film without a picture', flat(230, 150, 95)], ['the holder', flat(24, 20, 18)], ['the light table', flat(250, 250, 250)]]) {
    assert.equal(pictureGoesOn(beside(around), frame), false, name);
    assert.equal(pictureGoesOn(beside(around), [...frame].reverse()), false, `${name}, the corners the other way round`);
  }
  // Under a poster the wall is as dense as the poster: neither clear film nor the holder.
  assert.equal(pictureGoesOn(beside(flat(88, 62, 40)), frame), true, 'a wall around a poster');
  assert.equal(pictureGoesOn(beside((x, y) => (x < 120 ? [88, 62, 40] : [230, 150, 95])), frame), false, 'one side alone may be the next picture');
  assert.equal(pictureGoesOn(beside((x, y) => (x < 120 || y < 80 ? [88, 62, 40] : [230, 150, 95])), frame), true, 'two are the picture');
  // At the edge of the scan there is nothing to see beside the frame.
  assert.equal(pictureGoesOn(beside(flat(88, 62, 40)), box(0, 0, 600, 400)), false, 'the whole scan');
  // The holder in the shade of its own walls, and film darker towards the corner of the light.
  assert.equal(pictureGoesOn(beside((x, y) => (x < 114 || x >= 486 || y < 74 || y >= 326 ? [20, 18, 16] : [70, 44, 28])), frame), false, 'a dim edge, then the holder');
  assert.equal(pictureGoesOn(beside((x) => [230, 150, 95].map((v) => v * (1 - 0.18 * x / 600))), frame), false, 'the light falls off');
}

assert.equal(showsSurround(null), false);
assert.equal(showsSurround({ data: new Uint8ClampedArray(16), width: 2, height: 2 }), false);
console.log('scan surround: holders, light, film and paper around a picture; skies, nights and windows in one');
