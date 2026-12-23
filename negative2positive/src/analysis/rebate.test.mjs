import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { clearFilmAround, pictureInsideRebate } from './rebate.js';
import { detectImageWindow, projectWindowCrop } from './imageWindowDetector.js';
import { AUTO_FRAME_FORMAT_RATIOS } from './autoFrameFormats.js';

globalThis.cv = await createRequire(import.meta.url)('@techstark/opencv-js');
globalThis.ImageData = class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
const targets = Object.entries(AUTO_FRAME_FORMAT_RATIOS).map(([key, ratio]) => ({ key, ratio }));

let seed = 7;
const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const CLEAR = [232, 168, 112], HOLDER = [6, 5, 5];

/**
 * Film in a holder: `film` and `picture` as [left, top, right, bottom] in pixels, the
 * picture turned by `turn` degrees about its middle. `scene(u, v)` gives the density of the
 * picture at u, v in 0..1 (0 is as clear as the rim).
 */
function scan({ width = 900, height = 620, film, picture, turn = 0, scene }) {
  const data = new Uint8ClampedArray(width * height * 4), [l, t, r, b] = picture;
  const cx = (l + r) / 2, cy = (t + b) / 2, cos = Math.cos(turn * Math.PI / 180), sin = Math.sin(turn * Math.PI / 180);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let colour = HOLDER;
    if (x >= film[0] && x < film[2] && y >= film[1] && y < film[3]) {
      const dx = x - cx, dy = y - cy, u = (dx * cos + dy * sin) / (r - l) + .5, v = (-dx * sin + dy * cos) / (b - t) + .5;
      const density = u >= 0 && u < 1 && v >= 0 && v < 1 ? scene(u, v) : 0;
      // The light falls off a little towards the corners.
      const light = 1 - .05 * ((x / width - .5) ** 2 + (y / height - .5) ** 2) * 4;
      colour = CLEAR.map((c, i) => (c * 10 ** (-density * [.5, .8, 1][i] * .45) + (random() - .5) * 5) * light);
    }
    data.set([...colour, 255], (y * width + x) * 4);
  }
  return new ImageData(data, width, height);
}
const corners = ([l, t, r, b]) => [{ x: l, y: t }, { x: r, y: t }, { x: r, y: b }, { x: l, y: b }];
const texture = (u, v) => .5 + .35 * Math.sin(u * 23) * Math.cos(v * 17);
const near = (points, wanted, within, message) => points.forEach((p, i) => assert.ok(
  Math.abs(p.x - wanted[i].x) <= within && Math.abs(p.y - wanted[i].y) <= within, `${message}: corner ${i} at ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, not ${wanted[i].x}, ${wanted[i].y}`));

const film = [60, 50, 846, 566], picture = [92, 66, 812, 546];
{
  const found = pictureInsideRebate(scan({ film, picture, scene: texture }), corners(film), targets);
  near(found.points, corners(picture), 2, 'a rim on all four sides');
  assert.equal(found.format, '135');
  assert.ok(Math.abs(found.tilt) < .05 && found.share > .8);
  // The colour of the rim itself, where the light is three to seven hundredths weaker than in the middle.
  assert.ok(found.clear.every((v, c) => v < CLEAR[c] + 1 && v > CLEAR[c] * .93), `the clear film's colour (${found.clear.map(v => v.toFixed(1))})`);
}
{
  // A JPEG keeps colour at half the resolution: beside the black holder the film's first pixel
  // is bluer than the film, and the next ones ring. That is no edge of a picture.
  const image = scan({ film, picture, scene: texture }), [l, t, r, b] = film;
  for (let y = t; y < b; y++) for (let x = l; x < r; x++) {
    const from = Math.min(x - l, r - 1 - x, y - t, b - 1 - y), at = (y * image.width + x) * 4;
    if (from === 0) image.data[at + 2] += 18;
    else if (from < 6) image.data[at + 2] += [-9, -7, 0, 3, 0][from - 1];
  }
  for (const out of [0, 1]) near(pictureInsideRebate(image, corners([l - out, t - out, r + out, b + out]), targets).points, corners(picture), 2, `a JPEG's rim, the window ${out} px wide of the film`);
}
{
  // The inner walls of a thick holder mirror the film. The window search finds the outside of
  // that band; the film begins behind it, and only then comes the rim.
  const image = scan({ film, picture, scene: texture }), [l, t, r, b] = film, wall = 18;
  const copy = image.data.slice(), pixel = (x, y) => copy.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 3);
  for (let y = t - wall; y < b + wall; y++) for (let x = l - wall; x < r + wall; x++) {
    if (x >= l && x < r && y >= t && y < b) continue;
    const seen = pixel(x < l ? 2 * l - 1 - x : x >= r ? 2 * r - 1 - x : x, y < t ? 2 * t - 1 - y : y >= b ? 2 * b - 1 - y : y);
    image.data.set([...seen].map((v) => v * .42), (y * image.width + x) * 4);
  }
  const window = corners([l - wall, t - wall, r + wall, b + wall]), found = pictureInsideRebate(image, window, targets);
  near(found.points, corners(picture), 2, 'the picture behind the mirror image of the film');
  near(found.film, corners(film), 2, 'the film without its mirror image');
  assert.ok(found.clear.every((v, c) => v < CLEAR[c] + 1 && v > CLEAR[c] * .93), 'its colour, not the dimmer mirror image');
}
{
  // The film lies askew in the holder: the crop follows the film.
  const found = pictureInsideRebate(scan({ film, picture, turn: 1, scene: texture }), corners(film), targets);
  assert.ok(Math.abs(found.tilt - 1) < .1, `the film's angle, not the holder's (${found.tilt})`);
}
{
  // Half the picture's border is as clear as the rim: deep shadows are.
  const scene = (u, v) => (u + v * .3 > .62 ? 0 : texture(u, v));
  const found = pictureInsideRebate(scan({ film, picture, scene }), corners(film), targets);
  near(found.points.filter((_, i) => i === 0 || i === 3), corners(picture).filter((_, i) => i === 0 || i === 3), 3, 'the sides that show');
}
{
  // The holder hides the picture's upper and lower edge: only the sides move.
  const wide = [92, 50, 812, 562], cut = [60, 60, 846, 534];
  const found = pictureInsideRebate(scan({ film: cut, picture: wide, scene: texture }), corners(cut), targets);
  assert.ok(Math.abs(found.points[0].x - 92) <= 2 && Math.abs(found.points[1].x - 812) <= 2, 'left and right are the picture');
  assert.ok(Math.abs(found.points[0].y - 60) <= 2 && Math.abs(found.points[2].y - 534) <= 2, 'above and below are the holder');
}
{
  // The picture fills the window: there is no rim, whatever its own borders look like.
  assert.equal(pictureInsideRebate(scan({ film, picture: [40, 30, 866, 586], scene: texture }), corners(film), targets), null);
  // A roof against a night sky is straight and has clear film above it, and is no rim.
  const roof = (u, v) => (v < .16 ? 0 : texture(u, v));
  assert.equal(pictureInsideRebate(scan({ film: [60, 50, 846, 574], picture: [40, 30, 866, 594], scene: roof }), corners([60, 50, 846, 574]), targets), null);
  // Neither is a screen in a dark room: a rim is never that wide.
  const screen = (u, v) => (u > .17 && u < .83 && v > .17 && v < .83 ? texture(u, v) : 0);
  assert.equal(pictureInsideRebate(scan({ film, picture: [40, 30, 866, 586], scene: screen }), corners(film), targets), null);
  // A positive has no clear rim either: unexposed slide film is black.
  assert.equal(pictureInsideRebate(scan({ film, picture, scene: (u, v) => 2.4 - texture(u, v) }), corners(picture), targets), null);
}
{
  // The window is the picture itself: the clear film lies outside it, if any shows.
  const isFilm = (colour, message) => assert.ok(colour?.every((v, c) => v < CLEAR[c] + 3 && v > CLEAR[c] * .93), `${message} (${colour?.map(v => v.toFixed(1))})`);
  const image = scan({ film, picture, scene: texture });
  isFilm(clearFilmAround(image, corners(picture)), 'the film around the picture');
  assert.equal(clearFilmAround(image, corners(film)), null, 'around the film is the holder');
  // Shown on one side only, and there a third of it lies in the picture's neighbour.
  isFilm(clearFilmAround(scan({ film: [92, 66, 846, 546], picture, scene: texture }), corners(picture)), 'film on one side');
  // The holes of a 35 mm film let the light through, brighter than any film.
  const [l, t, r] = picture;
  for (let x = l; x < r; x++) if ((x - l) % 40 < 24) for (let y = t - 14; y < t - 3; y++) image.data.set([255, 255, 255, 255], (y * image.width + x) * 4);
  isFilm(clearFilmAround(image, corners(picture)), 'the film, not the light in its holes');
  // Slide film is black where nothing was exposed.
  assert.equal(clearFilmAround(scan({ film, picture, scene: (u, v) => texture(u, v) - 2 }), corners(picture)), null, 'around a picture that is clearer than its surround');
}
{
  // The whole search: a window that shows much of the gaps beside the picture has not the
  // proportions of a format, and is found by the picture in it.
  const long = [40, 60, 880, 540], inside = [118, 66, 820, 534];
  const image = scan({ width: 920, film: long, picture: inside, scene: texture }), window = detectImageWindow(image, targets);
  assert.equal(window.detectedFormat, '135');
  const crop = projectWindowCrop(window, image, image, image);
  assert.ok(Math.abs(crop.left - 118) <= 4 && Math.abs(crop.top - 66) <= 4 && Math.abs(crop.width - 702) <= 6 && Math.abs(crop.height - 468) <= 6, JSON.stringify(crop));
  assert.ok(window.clearFilm.every((v, c) => v < CLEAR[c] + 1 && v > CLEAR[c] * .93), `the window brings the clear film's colour (${window.clearFilm})`);
  // Found as the picture already, or as the film with the picture in it: then the film stays known.
  if (window.film) for (const p of corners(long)) assert.ok(window.film.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 6), JSON.stringify(window.film));
}
{
  // A flat scan of the film alone: clear film out to the edges of the scan, and no holder that an
  // import which keeps the film's edges would have to cut off.
  const scanned = scan({ film: [0, 0, 900, 620], picture, scene: texture }), [l, t, r, b] = picture;
  assert.equal(pictureInsideRebate(scanned, corners([l - 6, t - 6, r + 6, b + 6]), targets).open, true, 'the film goes on past the window');
  assert.equal(pictureInsideRebate(scan({ film, picture, scene: texture }), corners(film), targets).open, false, 'the film ends at the holder');
  const window = detectImageWindow(scanned, targets), crop = projectWindowCrop(window, scanned, scanned, scanned);
  assert.ok(Math.abs(crop.left - l) <= 4 && Math.abs(crop.width - (r - l)) <= 6, JSON.stringify(crop));
  assert.ok(!window.film, 'no part of the scan is the film more than the rest');
}
console.log('the picture is found inside a rim of clear film, and only there');
