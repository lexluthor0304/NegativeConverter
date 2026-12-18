import assert from 'node:assert/strict';
import { base, scenes, measure } from '../../test-fixtures/neutralAxisChart.mjs';
import { stocks, wedge } from '../../test-fixtures/densityWedge.mjs';
import { analyzeSilverCoreFrame, convertColorWithSilverCore, measureSilverCoreLayers, resolveSilverCoreParams } from './silverAdapter.js';
import { convertInBands } from './silverBands.js';
import { aggregateRollAnalysis, sanitizeRollFrameForSettings } from '../app/rollAnalysis.js';
import { checkedResponse, responseAt, inverseResponse } from '../silvercore/analysis/densityResponse.js';
import { rollAxisLevels } from '../silvercore/analysis/neutralAxis.js';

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
for (const stock of stocks) for (const scene of Object.keys(scenes)) {
  const image = frame(wedge(scene, stock));
  const levels = await analyzeSilverCoreFrame(image, settings);
  const label = stock + ' ' + scene;
  assert.ok(levels[0].densityResponse && levels[2].densityResponse, label);
  for (const c of [0, 2]) {
    const knots = levels[c].densityResponse;
    assert.deepEqual(checkedResponse(knots), knots);
    let previous = -1;
    for (let code = 0; code <= 65535; code++) {
      const actual = responseAt(knots, code);
      assert.ok(actual > previous, 'strictly monotone');
      assert.ok(Math.abs(inverseResponse(knots, actual) - code) < 1e-8);
      previous = actual;
    }
  }
  const whole = await convertColorWithSilverCore(image, settings, options);
  const result = measure(whole.__image16);
  assert.ok(result.mean < 1 && result.p95 < 2.5, label + JSON.stringify(result));
  assert.equal(result.clippedPercent, 0, label);
  const [r, g, b] = result.rgb;
  if (scene === 'blue') assert.ok(b > g && g > r && b - r > 40);
  if (scene === 'green') assert.ok(g > Math.max(r, b) + 30);
  if (scene === 'amber') assert.ok(r > g && g > b && r - b > 40);
  if (scene === 'neutral') assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 2);
  if (scene === 'blue') {
    const bands = await convertInBands({ imageData: image, settings, options }, 7);
    assert.deepEqual(bands.data16, whole.__image16.data, 'split at non-integral band boundaries');
    assert.deepEqual(bands.data8, whole.data);
  }
}

// A short roll shares the same masked strip and different dominant colours.
// Each pair covers a third of the wedge. Share observations even
// when an individual frame has too little evidence for a curve.
const mask = { ...base, r: 226, g: 156, b: 99, method: 'manual' };
const samples = [];
for (let i = 0; i < 6; i++) {
  const first = Math.floor(i / 2) / 3;
  const partial = { greyFrom: first, greyTo: first + 1 / 3 };
  const image = frame(wedge(['amber', 'blue', 'green'][i % 3], 'crossover', { ...partial, seed: i + 99 }));
  const roll = { collectLayers: true };
  const channelData = await analyzeSilverCoreFrame(image, settings, 'color', roll);
  assert.ok(roll.axis.points.length < 12);
  assert.ok(channelData.every(c => !c.densityResponse), 'a single frame cannot establish a curved response');
  if (!i) assert.deepEqual(roll.layers, await measureSilverCoreLayers(image, settings));
  samples.push({ id: String(i), channelData, axis: roll.axis, negativeMean: 0.5, filmBase: mask });
}
const roll = aggregateRollAnalysis(samples);
assert.equal(roll.usable, samples.length);
assert.ok(roll.channelData[0].densityResponse);
assert.equal(rollAxisLevels(samples.slice(0, 2).map(s => s.axis)), null);
assert.equal(rollAxisLevels([...samples.map(s => s.axis), null]), null);
const persisted = sanitizeRollFrameForSettings(JSON.parse(JSON.stringify({ locked: true, channelData: roll.channelData })));
assert.deepEqual(persisted.channelData[0].densityResponse, roll.channelData[0].densityResponse);
const locked = { ...settings, analysisOverride: persisted.channelData };
assert.deepEqual(resolveSilverCoreParams('color', locked).analysisOverride, persisted.channelData);
const check = frame(wedge('blue', 'crossover', { seed: 999, width: 170 }));
const rendered = await convertColorWithSilverCore(check, locked, options);
assert.ok(measure(rendered.__image16).mean < 1);
assert.deepEqual((await convertInBands({ imageData: check, settings: locked, options }, 5)).data16, rendered.__image16.data);

for (const invalid of [[1, 2], Array(65).fill(5), Array(65).fill(0).with(50, 5000), Array(65).fill(0).with(5, NaN)]) {
  assert.equal(checkedResponse(invalid), null);
  const bad = structuredClone(persisted);
  bad.channelData[0].densityResponse = invalid;
  assert.equal(sanitizeRollFrameForSettings(bad).channelData[0].densityResponse, undefined);
}
console.log('Density response: monotonicity, held-out grey wedge, hue, roll calibration, persisted locks and band parity passed');
