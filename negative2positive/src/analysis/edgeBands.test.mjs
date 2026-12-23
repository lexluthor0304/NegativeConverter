import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pictureBesideBands } from './edgeBands.js';
import { detectFrameAndRotation } from './autoFrameAnalyzer.js';
import { canAutoApplyImportFrame, clearFilmSeen, AUTO_FRAME_DEFAULT_120_FORMATS } from './autoFrameFormats.js';
import { rotatePreviewImageData } from './autoFramePreview.js';

globalThis.cv = await createRequire(import.meta.url)('@techstark/opencv-js');
globalThis.ImageData = class { constructor(data, width, height) { if (typeof data === 'number') { this.data = new Uint8ClampedArray(data * width * 4); this.width = data; this.height = width; } else Object.assign(this, { data, width, height }); } };

let seed = 7;
const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const CLEAR = [226, 164, 110], HOLDER = [6, 5, 5];

/**
 * A negative of which the scan shows `picture` ([left, top, right, bottom], beyond the scan's
 * edges where the scan cuts it off), turned by `turn` degrees, on `film` of the same kind of
 * box, with the holder around that. `density(u, v)` is that of the scene, 0 as clear as the film.
 */
function scan({ width = 900, height = 600, film = [-99, -99, 9999, 9999], picture, turn = 0, grain = 5, falloff = .05, density }) {
  const data = new Uint8ClampedArray(width * height * 4), [l, t, r, b] = picture, cx = (l + r) / 2, cy = (t + b) / 2;
  const cos = Math.cos(turn * Math.PI / 180), sin = Math.sin(turn * Math.PI / 180);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let colour = HOLDER;
    if (x >= film[0] && x < film[2] && y >= film[1] && y < film[3]) {
      const dx = x - cx, dy = y - cy, u = (dx * cos + dy * sin) / (r - l) + .5, v = (-dx * sin + dy * cos) / (b - t) + .5;
      const d = u >= 0 && u < 1 && v >= 0 && v < 1 ? density(u, v) : 0, light = 1 - falloff * ((x / width - .5) ** 2 + (y / height - .5) ** 2) * 4;
      colour = CLEAR.map((c, i) => (c * 10 ** (-d * [.5, .8, 1][i] * .45) + (random() - .5) * grain) * light);
    }
    data.set([...colour, 255], (y * width + x) * 4);
  }
  return new ImageData(data, width, height);
}
const texture = (u, v) => .5 + .35 * Math.sin(u * 23) * Math.cos(v * 17);
const settings = { enabled: true, onImport: true, minConfidence: .55, highConfidence: .72, autoApplyHighConfidence: true, formatPreference: 'auto', neutralLineSearch: true, deterministicPreview: true,
  allowed120Formats: Object.fromEntries(AUTO_FRAME_DEFAULT_120_FORMATS.map((f) => [f, true])) };
const detect = (image, frameFilmType = 'color') => detectFrameAndRotation(image, { settings, frameFilmType, rotatedOutput: 'none', rotateImageData: rotatePreviewImageData });
const isCrop = (result, [l, t, r, b], within, message) => {
  assert.ok(result?.cropRegion, `${message}: no crop`);
  const { left, top, width, height } = result.cropRegion, got = [left, top, left + width, top + height];
  assert.ok(got.every((v, i) => Math.abs(v - [l, t, r, b][i]) <= within), `${message}: ${got} instead of ${[l, t, r, b]}`);
};

// The bars of a panorama mask: the picture runs from one end of the scan to the other.
{
  const image = scan({ picture: [-20, 112, 920, 486], density: texture }), result = detect(image);
  isCrop(result, [0, 112, 900, 486], 3, 'a panorama between two bars');
  assert.equal(result.diagnostics.method, 'edge-bands');
  assert.ok(canAutoApplyImportFrame(result, settings), 'it is cropped without a question');
  assert.ok(clearFilmSeen(result, settings).every((v, c) => Math.abs(v - CLEAR[c]) < CLEAR[c] * .06), 'the bars are the film without a picture');
  assert.notEqual(detect(image, 'positive')?.diagnostics?.method, 'edge-bands', 'of a positive nobody can say so');
}
// The gap between two pictures on one side of a lab's scan, the film a little askew.
{
  const turn = .8, image = scan({ picture: [38, -30, 960, 640], turn, density: texture }), result = detect(image);
  assert.ok(Math.abs(result.angle + turn) < .15, `turned upright (${result.angle})`);
  const lost = 1 - result.cropRegion.width * result.cropRegion.height / (862 * 600);
  assert.ok(lost < .04 && result.cropRegion.left >= 38, `nothing of the gap is left, and little of the picture lost (${(100 * lost).toFixed(1)} %)`);
}
// The holder above and at the left with a rim of film behind it, the rest beyond the scan.
{
  const film = [40, 26, 9999, 9999], image = scan({ film, picture: [58, 41, 1500, 1100], density: texture }), result = detect(image);
  isCrop(result, [58, 41, 900, 600], 3, 'behind the holder and the rim');
  assert.deepEqual(result.diagnostics.scoreBreakdown.sides, [true, false, false, true]);
}
// A picture and a third of the next one: the whole one is meant. `strip` is a scan along the
// film, where a picture takes 600 pixels and the film between two 40.
const strip = (shift, scene = texture) => scan({ picture: [shift, -20, shift + 1920, 620], density: (u, v) => {
  const x = (u * 1920) % 640;
  return x < 40 ? 0 : scene((x - 40) / 600, v, Math.floor(u * 3));
} });
{
  const result = detect(strip(-520));
  isCrop(result, [160, 0, 760, 600], 3, 'the picture between two frame lines');
  assert.ok(canAutoApplyImportFrame(result, settings));
  isCrop(detect(strip(-20)), [20, 0, 620, 600], 3, 'the first of the two');
  isCrop(detect(strip(-90)), [0, 0, 550, 600], 3, 'the larger one, of which the scan cuts a little off');
}
// Two halves: nobody can tell which of them is meant.
assert.equal(pictureBesideBands(strip(-210)), null, 'as much of one picture as of the other');
// A line of trees between a lake and the sky crosses the picture as well.
{
  const lake = (u, v) => (v > .34 + .012 * Math.sin(u * 40) && v < .4 ? 0 : texture(u, v));
  assert.equal(pictureBesideBands(scan({ picture: [-5, -5, 905, 605], density: lake })), null, 'trees at the far side of a lake');
  const pole = (u, v) => (u > .3 && u < .36 && v > .06 ? 0 : texture(u, v));
  assert.equal(pictureBesideBands(scan({ picture: [-5, -5, 905, 605], density: pole })), null, 'a dark pole that ends below the sky');
}
// A bright sky is as dark on the film as the holder. Beside the holder it still begins at once;
// one that only grows lighter by and by has no edge to be cut at.
{
  const sky = (u, v) => 3.7 - 2.6 * Math.min(1, v / .4);
  isCrop(detect(scan({ film: [-99, 60, 9999, 9999], picture: [-20, 60, 920, 640], density: sky })), [0, 60, 900, 600], 8, 'a sky beside the holder');
  assert.notEqual(detect(scan({ picture: [-20, -20, 920, 640], grain: .5, falloff: 0, density: sky }))?.diagnostics?.method, 'edge-bands', 'a sky at the edge of the scan is picture');
}
// Dark things at the edge of a scene are as clear as the film, but do not end on one line.
{
  const hills = (u, v) => (v > .8 + .05 * Math.sin(u * 9) ? 0 : texture(u, v));
  assert.equal(pictureBesideBands(scan({ picture: [-5, -5, 905, 605], density: hills })), null, 'a dark foreground');
  const horizon = (u, v) => (v > .62 ? 0 : texture(u, v));
  assert.equal(pictureBesideBands(scan({ picture: [-5, -5, 905, 605], density: horizon })), null, 'the dark sea under a straight horizon is no narrow band');
  assert.equal(pictureBesideBands(scan({ picture: [-5, -5, 905, 605], density: texture })), null, 'a scan that is all picture');
}
console.log('edgeBands: ok');
