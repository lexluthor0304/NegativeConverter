import assert from 'node:assert/strict';
import { base, chart, measure, scenes } from '../../test-fixtures/neutralAxisChart.mjs';
import { analyzeSilverCoreFrame, convertColorWithSilverCore, resolveSilverCoreParams } from './silverAdapter.js';
import { convertInBands } from './silverBands.js';
import { analyzeImage } from '../silvercore/engine/ImageProcessor.js';
import { Engine } from '../silvercore/engine/Engine.js';
import { createAxisStats, mergeAxisStats, observeAxis } from '../silvercore/analysis/neutralAxis.js';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
function frame(plane) {
  const image = new ImageData(Uint8ClampedArray.from(plane.data, v => v >>> 8), plane.width, plane.height);
  image.__image16 = plane;
  return image;
}

const settings = { filmType: 'color', filmBase: base, colorModel: 'neutral-axis', borderBuffer: 0 };
const options = { forceFullProcess: true };
const standard = { ...settings, colorModel: 'standard' };
assert.equal(resolveSilverCoreParams('bw', settings).colorModel, 'mono');
assert.equal(resolveSilverCoreParams('positive', settings).colorModel, 'none');
assert.equal(resolveSilverCoreParams('color', {}).colorModel, 'standard');
for (const scene of Object.keys(scenes)) {
  const source = frame(chart(scene));
  const before = measure((await convertColorWithSilverCore(source, standard, options)).__image16);
  const after = measure((await convertColorWithSilverCore(source, settings, options)).__image16);
  assert.ok(after.mean < 1 && after.p95 < 2 && after.mean < before.mean, scene);
  assert.equal(after.clippedPercent, 0);
  const [r, g, b] = after.rgb;
  if (scene === 'green') assert.ok(g > Math.max(r, b) + 30);
  if (scene === 'blue') assert.ok(b > g && g > r && b - r > 40);
  if (scene === 'amber') assert.ok(r > g && g > b && r - b > 40);
}

const imageData = frame(chart('blue', 125, 101));
const roi = { ...settings, analysisRegion: { left: 0.03, top: 0.08, width: 0.94, height: 0.81 } };
const levels = await analyzeSilverCoreFrame(imageData, roi);
assert.equal(new Set(levels.map(c => c.meanPoint)).size, 1);
const whole = await convertColorWithSilverCore(imageData, roi, options);
for (const count of [1, 3, 7, 17]) {
  const bands = await convertInBands({ imageData, settings: roi, options }, count);
  assert.deepEqual(bands.data16, whole.__image16.data);
  assert.deepEqual(bands.data8, whole.data);
}
const lock = await analyzeSilverCoreFrame(imageData, standard);
const engine = new Engine(imageData.width, imageData.height);
engine.analyze(structuredClone(imageData.__image16), { ...settings, analysisOverride: lock });
assert.deepEqual(engine.channelData, lock);

const flat = chart('green');
for (let i = 0; i < flat.data.length; i += 4) flat.data.set([45000, 21000, 3855, 65535], i);
assert.deepEqual(analyzeImage(flat, settings), analyzeImage(flat, standard));
const blank = { ...flat, data: new Uint16Array(flat.data.length) };
assert.deepEqual(analyzeImage(blank, settings), analyzeImage(blank, { ...standard, excludeTransparent: true }));
const a = createAxisStats(), b = createAxisStats();
for (const value of [0, 65535]) observeAxis(a, value, value, value);
assert.equal(a.count.reduce((x, y) => x + y), 0);
observeAxis(b, 30000, 30100, 30200);
const ab = structuredClone(a);
mergeAxisStats(ab, b);
mergeAxisStats(b, a);
assert.deepEqual(ab, b);
// An excellent fit in a narrow slice of the exposure can give red a
// 40% output floor in the shadows of an otherwise high-contrast scan.
// The overall red transmission never reaches half of the blue range.
for (const n of [1, 4, 19]) {
  const width = 128 * n, height = 128;
  const data = new Uint16Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const t = y / (height - 1);
    for (let x = 0; x < width; x++) {
      const grey = 15000 + t * 14500;
      data.set(x < width / 4 ? [grey + 128, grey, grey - 64, 65535]
        : [13000 + 16500 * t, 9000 + 36000 * t, 2000 + 51000 * t, 65535],
      (y * width + x) * 4);
    }
  }
  const levels = analyzeImage({ width, height, data }, settings);
  assert.ok(levels[0].blackPointOrigin < 30500);
  assert.ok(levels[2].blackPointOrigin > 52000);
}
console.log('Neutral axis: chart colour, grey error, crop, roll lock, fallback and band parity passed');
