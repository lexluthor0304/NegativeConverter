import assert from 'node:assert/strict';
import { autoDetectFilmBase } from '../../analysis/filmBaseDetection.js';
import { detectFilmType } from '../../analysis/filmTypeDetection.js';
import { convertColorWithSilverCore } from '../../pipeline/silverAdapter.js';
import { wedge, stocks } from '../../../test-fixtures/densityWedge.mjs';
import { measure } from '../../../test-fixtures/neutralAxisChart.mjs';
import { estimateUnframedBase } from './unframedBase.js';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};

const mask = { r16: 55000, g16: 30100, b16: 12300 };
const prior = { r: 210, g: 140, b: 90 };
const suspect = { r16: 47500, g16: 22000, b16: 5100, confidence: 0.92 };
const flat = wedge('blue', 'toe', { mask, low: 0.66, high: 0.69 });
assert.equal(estimateUnframedBase({ ...flat, max: 65535 }, suspect, prior), null,
  'a narrow exposure range is not enough to replace the initial reading');
for (const stock of stocks) for (const scene of ['blue', 'green', 'amber', 'neutral']) {
  const plane = wedge(scene, stock, { width: 236, height: 172, mask, seed: 79, noise: 41 });
  const { width, height, data } = plane;
  const image = new ImageData(Uint8ClampedArray.from(data, v => v >>> 8), width, height);
  image.__image16 = plane;
  image.__scannerNegative = true;
  const detection = detectFilmType(image);
  const filmBase = autoDetectFilmBase(image, 10, { detection });
  const result = await convertColorWithSilverCore(image, {
    filmType: 'color', colorModel: 'neutral-axis', borderBuffer: 10, filmBase,
  }, { forceFullProcess: true });
  const { mean, rgb: [r, g, b] } = measure(result.__image16);
  const label = [stock, scene, mean, r, g, b].join(' ');
  assert.equal(detection.filmType, 'color', label + ' ' + detection.reason);
  assert.ok(mean < 4, label);
  if (scene === 'blue') assert.ok(b > Math.max(r, g) + 25, label);
  if (scene === 'green') assert.ok(g > Math.max(r, b) + 25, label);
  if (scene === 'amber') assert.ok(r > g + 20 && g > b + 20, label);
  if (scene === 'neutral') assert.ok(Math.max(r, g, b) - Math.min(r, g, b) < 5, label);
  const measured = autoDetectFilmBase(image, 10, { detection: { bareFilm: { base: suspect } } });
  for (const key of ['r16', 'g16', 'b16']) assert.equal(measured[key], suspect[key], 'bare film wins');
}
console.log('Unframed deep masks, dominant colours, narrow ranges and bare film passed');
