import assert from 'node:assert/strict';
import { convertColorWithSilverCore } from './silverAdapter.js';
import { autoDetectFilmBase } from '../analysis/filmBaseDetection.js';
import { detectFilmType } from '../analysis/filmTypeDetection.js';
import { evaluateDensity } from '../../test-fixtures/densitySuite.mjs';
import { estimateUnframedBase } from '../silvercore/analysis/unframedBase.js';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
let total = 0, typed = 0;
for await (const result of evaluateDensity({ convertColorWithSilverCore, autoDetectFilmBase, detectFilmType })) {
  const { bits, scene, mean, p95, clippedPercent, rgb: [r, g, b], detection } = result;
  const label = JSON.stringify(result);
  assert.ok(mean < (bits === 16 ? 2 : 3) && p95 < 7, label);
  assert.equal(clippedPercent, 0, label);
  if (scene === 'blue') assert.ok(b > g && g > r && b - r > 40, label);
  if (scene === 'green') assert.ok(g > Math.max(r, b) + 30, label);
  if (scene === 'amber') assert.ok(r > g && g > b && r - b > 40, label);
  if (scene === 'neutral') assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 3, label);
  if (detection.filmType === 'color') typed++;
  else assert.equal(detection.confidence, 'low', 'an ambiguous case must ask for review ' + label);
  total++;
}
assert.equal(total, 120);
assert.ok(typed >= 114, 'polarity coverage');
const source = { data: new Uint16Array(128 * 128 * 4), width: 128, height: 128, max: 65535 };
const prior = { r: 210, g: 140, b: 90 };
const estimate = { r16: 48500, g16: 22500, b16: 9700, confidence: 0.9 };
for (const alpha of [0, 65535]) {
  for (let i = 0; i < source.data.length; i += 4) source.data.set([42000, 28500, 19000, alpha], i);
  assert.equal(estimateUnframedBase(source, estimate, prior), null, 'a single tone cannot define another base');
}
console.log('Automatic base, hue, uncertainty and grey errors passed for ' + total + ' scans. Detected colour ' + typed);
