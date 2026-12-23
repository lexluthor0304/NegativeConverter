// The pictures of a scan that shows several (stripPictures.js), on drawn scans.
import assert from 'node:assert/strict';
import cvPromise from '@techstark/opencv-js';
import { picturesOnScan } from './stripPictures.js';
import { AUTO_FRAME_FORMAT_RATIOS } from './autoFrameFormats.js';

globalThis.cv = await cvPromise;
const targets = Object.entries(AUTO_FRAME_FORMAT_RATIOS).map(([key, ratio]) => ({ key, ratio }));
const BASE = [215, 150, 95], LIGHT = [252, 252, 252], HOLDER = [6, 6, 7];

function noise(seed) {
  let state = seed;
  return (reach) => { state = (state * 1103515245 + 12345) & 0x7fffffff; return (state / 0x7fffffff - .5) * 2 * reach; };
}

/**
 * A scan of `width` x `height`: strips of film `{ x, y, count, w, h, gap, tilt }` with `count`
 * pictures, on `around`. Each picture is a landscape of its own: a sky, a ground, a few things.
 */
function scan(width, height, strips, { around = LIGHT, film = BASE, holes = true, slide = false, seed = 7 } = {}) {
  const data = new Uint8ClampedArray(width * height * 4), random = noise(seed), grain = Float32Array.from({ length: 4096 }, () => random(3));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let rgb = around;
    for (const { x: sx, y: sy, count, w, h, gap, tilt = 0, dense = 1 } of strips) {
      const turn = -tilt * Math.PI / 180, dx = x - sx, dy = y - sy, u = dx * Math.cos(turn) - dy * Math.sin(turn), v = dx * Math.sin(turn) + dy * Math.cos(turn);
      const rim = h * .22, length = count * w + (count + 1) * gap;
      if (u < 0 || u >= length || v < -rim || v >= h + rim) continue;
      rgb = film;
      const hole = holes && (v < -rim * .3 && v > -rim * .75 || v > h + rim * .3 && v < h + rim * .75) && (u % (w / 8)) < w / 13;
      if (hole) { rgb = around; continue; }
      const at = Math.floor((u - gap) / (w + gap)), px = u - gap - at * (w + gap);
      if (v < 0 || v >= h || at < 0 || at >= count || px < 0 || px >= w) continue;
      const horizon = .35 + .1 * at, sky = v / h < horizon, thing = Math.hypot(px / w - .3 - .1 * at, v / h - .6) < .16;
      const share = (thing ? .3 : sky ? .22 + .1 * v / h : .55 + .15 * px / w) * dense;
      rgb = slide ? [230, 210, 190].map((value, c) => value * share * (sky && c === 2 ? 1.3 : 1)) : film.map((value, c) => value * share * (c === 2 && sky ? .8 : 1));
    }
    const o = (y * width + x) * 4, g = grain[(x * 31 + y * 17) & 4095];
    for (let c = 0; c < 3; c++) data[o + c] = rgb[c] + (rgb === around ? 0 : g);
    data[o + 3] = 255;
  }
  return { width, height, data };
}
// Where a picture of a strip was drawn, in shares of the scan.
function drawn({ x, y, w, h, gap, tilt = 0 }, at, { width, height }) {
  const turn = tilt * Math.PI / 180, left = gap + at * (w + gap);
  return [[left, 0], [left + w, 0], [left + w, h], [left, h]].map(([u, v]) => ({ x: (x + u * Math.cos(turn) - v * Math.sin(turn)) / width, y: (y + u * Math.sin(turn) + v * Math.cos(turn)) / height }));
}
const off = (corners, truth, { width, height }) => Math.max(...corners.map((p, i) => Math.hypot((p.x - truth[i].x) * width, (p.y - truth[i].y) * height)));

// ---- A strip on a light table, a little askew ----
{
  const strip = { x: 40, y: 190, count: 4, w: 190, h: 127, gap: 11, tilt: 1.2 }, image = scan(900, 420, [strip]), found = picturesOnScan(image, targets);
  assert.equal(found.pictures.length, 4);
  found.pictures.forEach(({ corners, clear }, at) => {
    assert.ok(off(corners, drawn(strip, at, image), image) < 4.5, `picture ${at + 1} lies ${off(corners, drawn(strip, at, image), image).toFixed(1)} px off`);
    assert.ok(clear.every((value, c) => Math.abs(value - BASE[c]) < 4), `the film beside it: ${clear}`);
  });
  assert.ok(found.pictures.includes(found.typical), 'one of them stands for the rest');
}
// ---- Two strips: strip by strip, each from its start; the holder black ----
{
  const strips = [{ x: 60, y: 90, count: 3, w: 210, h: 140, gap: 12 }, { x: 60, y: 330, count: 3, w: 210, h: 140, gap: 12 }];
  const image = scan(820, 560, strips, { around: HOLDER, holes: false }), found = picturesOnScan(image, targets);
  assert.equal(found.pictures.length, 6);
  strips.forEach((strip, row) => [0, 1, 2].forEach((at) => assert.ok(off(found.pictures[row * 3 + at].corners, drawn(strip, at, image), image) < 4.5, `strip ${row + 1}, picture ${at + 1}`)));
}
// ---- The strip upright in the scanner: from the top ----
{
  const strip = { x: 40, y: 130, count: 4, w: 190, h: 127, gap: 11 }, lying = scan(900, 390, [strip]);
  const image = { width: lying.height, height: lying.width, data: new Uint8ClampedArray(lying.data.length) };
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) image.data.set(lying.data.subarray((x * lying.width + y) * 4, (x * lying.width + y) * 4 + 4), (y * image.width + x) * 4);
  const found = picturesOnScan(image, targets), tops = found.pictures.map(({ corners }) => corners[0].y * image.height);
  assert.equal(tops.length, 4);
  tops.forEach((top, at) => assert.ok(Math.abs(top - drawn(strip, at, lying)[0].x * lying.width) < 4.5, `from the top: ${tops}`));
}
// ---- Slides: black between the pictures, and no base to measure ----
{
  const image = scan(900, 360, [{ x: 30, y: 120, count: 4, w: 195, h: 130, gap: 10 }], { film: [14, 13, 15], holes: false, slide: true, around: [14, 13, 15] });
  const found = picturesOnScan(image, targets);
  assert.equal(found.pictures.length, 4);
  assert.ok(found.pictures.every(({ clear }) => clear === null), 'film that is dark between the pictures is no film base');
}
// ---- One picture is one picture ----
{
  assert.equal(picturesOnScan(scan(700, 480, [{ x: 60, y: 90, count: 1, w: 450, h: 300, gap: 20 }]), targets), null, 'one frame of a strip');
  assert.equal(picturesOnScan(scan(400, 300, []), targets), null, 'an empty light table');
  // A house with two rows of windows, dark in a light wall.
  const wall = scan(900, 600, []), dark = [70, 60, 52];
  for (let y = 0; y < 600; y++) for (let x = 0; x < 900; x++) {
    const pane = [110, 330, 550].some((left) => x > left && x < left + 120 && (y > 120 && y < 200 || y > 330 && y < 410));
    const value = pane ? dark : [205 - y * .05, 180 - y * .05, 150 - y * .04];
    for (let c = 0; c < 3; c++) wall.data[(y * 900 + x) * 4 + c] = value[c] + ((x * 7 + y * 13) % 5);
  }
  assert.equal(picturesOnScan(wall, targets), null, 'windows are not pictures: the wall is as exposed as they are');
}
console.log('stripPictures: a strip, two strips, one upright, slides, and scans of one picture');
