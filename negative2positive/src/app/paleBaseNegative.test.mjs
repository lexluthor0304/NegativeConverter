import assert from 'node:assert/strict';
import { detectFilmType, readFilm } from '../analysis/filmTypeDetection.js';
import { autoDetectFilmBase } from '../analysis/filmBaseDetection.js';
import { imageAreaFromRect } from '../analysis/analysisRegion.js';

// A lab's 8-bit scan of a colour negative without an orange mask (HARMAN
// Phoenix II): its base is pale and purplish, about 203 / 198 / 216, and a
// panoramic mask left bare film above and below the picture, 19 % of the
// height each. The picture is thin: a sky of about 166 / 165 / 120, lit
// peaks (the densest film) near 115 / 140 / 105, a dark foreground close to
// the base. Grain about 6 levels. Synthetic, from the statistics of the
// owner's file, which is never committed.
function seeded(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const BASE = [203, 198, 216];
function phoenixScan({ width = 626, height = 415, sixteen = false, bands = 'rows', seed = 33, blacks = false, base = BASE } = {}) {
  const random = seeded(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const data = sixteen ? new Uint16Array(width * height * 4) : new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = bands === 'rows' ? y / height : x / width, v = bands === 'rows' ? x / width : y / height;
    let rgb;
    if (u < .19 || u >= .81) rgb = base;
    else {
      const t = (u - .19) / .62;
      const ridge = .55 + .08 * Math.sin(v * 19) + .05 * Math.sin(v * 53);
      if (t < ridge) rgb = [166 - 10 * t, 165 - 3 * t, 120 + 4 * t];
      else if (t < ridge + .22) rgb = (Math.floor(v * 40) + Math.floor(t * 30)) % 3 ? [115 + 30 * (t - ridge), 140, 105 + 40 * (t - ridge)] : [158, 165, 140];
      else rgb = [190, 185, 176];
      if (blacks && (Math.floor(v * 23) + Math.floor(t * 17)) % 5 === 0) rgb = [8, 10, 12];
    }
    const grain = 6 * gauss();
    const i = (y * width + x) * 4;
    for (let c = 0; c < 3; c++) {
      const value = Math.max(0, Math.min(255, rgb[c] + grain + 2 * gauss()));
      data[i + c] = sixteen ? Math.round(value * 257) : Math.round(value);
    }
    data[i + 3] = sixteen ? 65535 : 255;
  }
  return { width, height, data };
}

// The scan reads as the colour negative it is, from its bare film.
for (const sixteen of [false, true]) {
  for (const bands of ['rows', 'columns']) {
    const scan = bands === 'rows' ? phoenixScan({ sixteen }) : phoenixScan({ sixteen, bands, width: 415, height: 626 });
    const detection = detectFilmType(scan);
    assert.equal(detection.filmType, 'color', `mask-less negative (${bands}, ${sixteen ? 16 : 8} bit) is a colour negative: ${JSON.stringify(detection)}`);
    assert.equal(detection.reason, 'paleRebate');
    assert.equal(detection.confidence, 'medium');
    // The picture between the bands, for the colour analysis.
    const { picture, base } = detection.bareFilm;
    const [start, size] = bands === 'rows' ? [picture.top, picture.height] : [picture.left, picture.width];
    assert.ok(Math.abs(start - .19) < .02 && Math.abs(size - .62) < .03, `picture between the bands: ${JSON.stringify(picture)}`);
    assert.equal(bands === 'rows' ? picture.width : picture.height, 1);
    assert.ok([base.r, base.g, base.b].every((value, c) => Math.abs(value - BASE[c]) <= 3), `bare film colour: ${JSON.stringify(base)}`);
    // Its film base is the bare film, not the warm sky the orange search took.
    const filmBase = autoDetectFilmBase(scan, 10);
    assert.ok([filmBase.r, filmBase.g, filmBase.b].every((value, c) => Math.abs(value - BASE[c]) <= 3), `film base: ${JSON.stringify(filmBase)}`);
    assert.ok(Math.abs(filmBase.b16 / 257 - BASE[2]) <= 3);
    const area = imageAreaFromRect(picture);
    assert.equal(area.length, 4);
    assert.deepEqual(area[0], { x: picture.left, y: picture.top });
    assert.deepEqual(area[2], { x: picture.left + picture.width, y: picture.top + picture.height });
  }
}
console.log('paleBaseNegative: a mask-less colour negative is typed colour, with its bare film as base and picture area');

// What the rule must not take for bare film; the picture then decides (filmTypeNetwork.js).
// A print or slide with a pale border has deep blacks in the picture.
const withBlacks = readFilm(phoenixScan({ blacks: true }));
assert.equal(withBlacks.filmType, 'positive', `pale border around a picture with blacks: ${JSON.stringify(withBlacks)}`);
assert.equal(withBlacks.bareFilm, undefined);
// A white (clipped) border is paper or a light box, not film.
assert.equal(readFilm(phoenixScan({ base: [255, 255, 255] })).filmType, 'positive');
// One side alone is no rebate (a pale sky at the top of a hazy picture).
{
  const scan = phoenixScan();
  const { width, height, data } = scan;
  for (let y = Math.floor(height * .81); y < height; y++) for (let x = 0; x < width; x++) data.set([150, 120, 90], (y * width + x) * 4);
  assert.notEqual(detectFilmType(scan).reason, 'paleRebate', 'bare film on one side only');
}
// The picture lighter than the "rebate" in a channel: a pale band of the scene, not bare film.
{
  const scan = phoenixScan();
  const { width, height, data } = scan;
  for (let y = Math.floor(height * .4); y < Math.floor(height * .45); y++) for (let x = 0; x < width; x++) data.set([240, 230, 245], (y * width + x) * 4);
  assert.notEqual(detectFilmType(scan).reason, 'paleRebate', 'picture lighter than the bands');
}
// A B&W negative with clear rebates stays a B&W negative.
{
  const random = seeded(3);
  const width = 320, height = 214, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = y < height * .19 || y >= height * .81 ? 205 : 110 + ((x * 3 + y * 2) % 80);
    const n = Math.round(4 * (random() - .5));
    data.set([v + n, v + n, v + n, 255], (y * width + x) * 4);
  }
  assert.equal(detectFilmType({ width, height, data }).filmType, 'bw');
}
// An orange-masked negative with its rebate keeps its own verdicts and base.
{
  const width = 320, height = 214, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const t = (x + y) % 70;
    const rgb = y < height * .19 || y >= height * .81 ? [230, 160, 85] : [130 + t, 60 + t * .6, 25 + t * .25];
    data.set([...rgb, 255], (y * width + x) * 4);
  }
  const detection = detectFilmType({ width, height, data });
  assert.equal(detection.filmType, 'color');
  assert.notEqual(detection.reason, 'paleRebate');
  assert.equal(detection.bareFilm, undefined);
}
assert.equal(imageAreaFromRect(null), null);
assert.equal(imageAreaFromRect({ left: 0, top: 0, width: 0, height: 1 }), null);
console.log('paleBaseNegative: prints, white borders, one-sided pale areas, B&W and masked negatives keep their types');
