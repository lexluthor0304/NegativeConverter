// The roll's layer curves inside the conversion (layerCurves.js): the
// film-base compensation carries them, the adapter's caches tell two rolls'
// curves apart, only a colour negative with a film base uses them, and the
// roll's record keeps them for a locked frame with the colour correction on.
// Run with: node negative2positive/src/pipeline/layerCurves.conversion.test.mjs
import assert from 'node:assert/strict';
import { sha } from './oracle/adapterParity.mjs';
import { convertFrameWithRouter } from './conversionRouter.js';
import { invalidateSilverCoreCache, measureSilverCoreLayers, analyzeSilverCoreFrame } from './silverAdapter.js';
import { applyFilmBaseCompensationToBuffer, computeFilmBaseGains } from './filmBaseCompensation.js';
import { sanitizeLayerCurves, layerCurveLut, buildLayerCurves, LAYER_NODES } from './layerCurves.js';
import { sanitizeRollFrameForSettings, rollFrameLayers } from '../app/rollAnalysis.js';
import { dropExpiredMeasurement } from '../app/filmTypeOverride.js';
import { defaultExpiredRescueParams, EXPIRED_RESCUE_DEFAULTS } from './expiredRescue.js';

const curvesOf = (toe, bend) => sanitizeLayerCurves({ version: 1, frames: 8,
  r: { x0: 0.05, x1: 0.9, y: Array.from({ length: LAYER_NODES }, (_, i) => { const x = 0.05 + 0.85 * i / (LAYER_NODES - 1); return x - toe * Math.exp(-x / 0.2); }) },
  b: { x0: 0.02, x1: 0.7, y: Array.from({ length: LAYER_NODES }, (_, i) => { const x = 0.02 + 0.68 * i / (LAYER_NODES - 1); return x + bend * x * x; }) },
  departure: { r: toe / 2, b: bend / 8 } });
const curves = curvesOf(0.12, 0.5);
const other = curvesOf(0.2, 0.3);
assert.ok(curves && other && curves.id !== other.id, 'two rolls\' curves have two ids');

// ---- film-base compensation: gain, then the layer's curve ------------------------
{
  const base = { r16: 52000, g16: 36000, b16: 24000 };
  const options = { method: 'density', strength: 1 };
  const gains = computeFilmBaseGains(base, options);
  const make = () => { const d = new Uint16Array(65536 * 4); for (let v = 0; v < 65536; v++) d.set([v, v, v, (v * 7) & 65535], v * 4); return d; };
  const plain = make();
  applyFilmBaseCompensationToBuffer(plain, base, options);
  const curved = make();
  assert.deepEqual(applyFilmBaseCompensationToBuffer(curved, base, { ...options, layerCurves: curves }), gains, 'the gains reported are the gains');
  const luts = [layerCurveLut(gains.r, curves.r), layerCurveLut(gains.g, null), layerCurveLut(gains.b, curves.b)];
  let moved = 0;
  for (let v = 0; v < 65536; v++) {
    for (let c = 0; c < 3; c++) assert.equal(curved[v * 4 + c], luts[c][v], `channel ${c} of ${v}`);
    assert.equal(curved[v * 4 + 1], plain[v * 4 + 1], 'green is the reference layer');
    assert.equal(curved[v * 4 + 3], (v * 7) & 65535, 'alpha is left alone');
    if (curved[v * 4] !== plain[v * 4] || curved[v * 4 + 2] !== plain[v * 4 + 2]) moved++;
  }
  assert.ok(moved > 30000, 'the curves move red and blue');
  // 8-bit planes go through the same tables.
  const small = new Uint8ClampedArray([200, 150, 90, 255, 40, 30, 20, 255]);
  const smallPlain = small.slice();
  applyFilmBaseCompensationToBuffer(smallPlain, { r: 210, g: 140, b: 90 }, options);
  applyFilmBaseCompensationToBuffer(small, { r: 210, g: 140, b: 90 }, { ...options, layerCurves: curves });
  assert.equal(small[1], smallPlain[1]); assert.equal(small[5], smallPlain[5]);
  assert.ok(small[4] !== smallPlain[4] || small[6] !== smallPlain[6], 'an 8-bit plane is curved too');
  // Another roll's curves are not served from the first one's tables.
  const second = make();
  applyFilmBaseCompensationToBuffer(second, base, { ...options, layerCurves: other });
  assert.notDeepEqual(second, curved);
  const first = make();
  applyFilmBaseCompensationToBuffer(first, base, { ...options, layerCurves: curves });
  assert.deepEqual(first, curved, 'and the first roll\'s come back the same');
}

// ---- the adapter ------------------------------------------------------------------
function negative(w, h) {
  const data = new Uint16Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = (x + y * 0.7) / (w + h); const i = (y * w + x) * 4;
    data.set([Math.round(52000 - 38000 * t + ((x * 131 + y * 71) % 900)), Math.round(36000 - 26000 * t + ((x * 97 + y * 53) % 700)),
      Math.round(24000 - 17000 * t + ((x * 61 + y * 89) % 500)), 65535], i);
  }
  return { width: w, height: h, data };
}
function frame(plane) {
  const data8 = new Uint8ClampedArray(plane.data.length);
  for (let i = 0; i < data8.length; i++) data8[i] = plane.data[i] >>> 8;
  const image = new ImageData(data8, plane.width, plane.height);
  image.__image16 = { width: plane.width, height: plane.height, data: new Uint16Array(plane.data) };
  return image;
}
const plane = negative(64, 40);
const convert = async (settings, { fresh = true } = {}) => {
  if (fresh) invalidateSilverCoreCache();
  const result = await convertFrameWithRouter({ imageData: frame(plane), settings: structuredClone(settings), options: { forceFullProcess: true } });
  return sha(result.__image16.data);
};
const colour = { filmType: 'color', colorModel: 'standard', filmBase: { r: 210, g: 140, b: 90 } };
{
  const without = await convert(colour);
  const withCurves = await convert({ ...colour, layerCurves: curves });
  assert.notEqual(withCurves, without, 'a colour negative converts through the curves');
  assert.equal(await convert({ ...colour, layerCurves: null }), without);
  // The caches of one slot tell the curves apart: no stale frame either way.
  invalidateSilverCoreCache();
  const sequence = [];
  for (const layerCurves of [null, curves, other, curves, null]) sequence.push(await convert({ ...colour, layerCurves }, { fresh: false }));
  assert.equal(sequence[0], without); assert.equal(sequence[1], withCurves); assert.equal(sequence[3], withCurves); assert.equal(sequence[4], without);
  assert.notEqual(sequence[2], withCurves); assert.notEqual(sequence[2], without);
  // Not a colour negative with a film base: the curves are nobody's.
  assert.equal(await convert({ filmType: 'bw', layerCurves: curves }), await convert({ filmType: 'bw' }), 'black-and-white film has one layer');
  assert.equal(await convert({ filmType: 'color', colorModel: 'standard', layerCurves: curves }), await convert({ filmType: 'color', colorModel: 'standard' }), 'no film base, no densities');
  assert.equal(await convert({ filmType: 'positive', layerCurves: curves }), await convert({ filmType: 'positive' }));
}
{
  // The analysis sees the frame the conversion converts.
  const before = await analyzeSilverCoreFrame(frame(plane), colour, 'color');
  const after = await analyzeSilverCoreFrame(frame(plane), { ...colour, layerCurves: curves }, 'color');
  assert.equal(before.length, 3);
  assert.equal(after[1].whitePointOrigin, before[1].whitePointOrigin, 'green is measured the same');
  assert.ok(after[0].blackPointOrigin !== before[0].blackPointOrigin || after[0].whitePointOrigin !== before[0].whitePointOrigin
    || after[2].blackPointOrigin !== before[2].blackPointOrigin || after[2].whitePointOrigin !== before[2].whitePointOrigin, 'red or blue is measured under the curves');
}
{
  // What the curves are measured from: only a colour negative with a base, never under curves.
  const tables = await measureSilverCoreLayers(frame(plane), colour, 'color');
  assert.ok(tables && tables.total > 0);
  const curved = await measureSilverCoreLayers(frame(plane), { ...colour, layerCurves: curves }, 'color');
  assert.deepEqual(curved.rg, tables.rg, 'the layers are measured before any curve');
  assert.equal(await measureSilverCoreLayers(frame(plane), { filmType: 'bw' }, 'bw'), null);
  assert.equal(await measureSilverCoreLayers(frame(plane), { filmType: 'color' }, 'color'), null);
  assert.equal(buildLayerCurves([tables, tables, tables]), null, 'three frames are not a roll');
}

// ---- the roll's record ------------------------------------------------------------
{
  const channelData = [5000, 4000, 3000].map((white, i) => ({ whitePointOrigin: white, blackPointOrigin: 50000 - i * 5000, meanPoint: 0.45, settingName: ['ToneCurvePV2012Red', 'ToneCurvePV2012Green', 'ToneCurvePV2012Blue'][i] }));
  const under = channelData.map(entry => ({ ...entry, whitePointOrigin: entry.whitePointOrigin + 500 }));
  const record = sanitizeRollFrameForSettings({ rollId: 'r', locked: true, channelData, layers: { curves, channelData: under } });
  assert.equal(record.layers.curves.id, curves.id);
  assert.deepEqual(record.layers.channelData.map(entry => entry.whitePointOrigin), [5500, 4500, 3500]);
  assert.deepEqual(sanitizeRollFrameForSettings(JSON.parse(JSON.stringify(record))), record, 'the record survives a project file');
  assert.equal(rollFrameLayers(record, true), record.layers);
  assert.equal(rollFrameLayers(record, false), null, 'only with the colour correction on');
  assert.equal(rollFrameLayers({ ...record, outlier: true }, true), null);
  assert.equal(rollFrameLayers(null, true), null);
  const plain = sanitizeRollFrameForSettings({ rollId: 'r', locked: true, channelData });
  assert.equal('layers' in plain, false, 'a roll without curves keeps the record it had');
  assert.equal('layers' in sanitizeRollFrameForSettings({ rollId: 'r', locked: false, layers: { curves, channelData: under } }), false, 'an unlocked frame has none');
  assert.equal('layers' in sanitizeRollFrameForSettings({ rollId: 'r', locked: true, channelData, layers: { curves: { id: 'x' }, channelData: under } }), false, 'invalid curves are dropped');
  assert.equal('layers' in sanitizeRollFrameForSettings({ rollId: 'r', locked: true, channelData, layers: { curves, channelData: [{}, {}, {}] } }), false, 'curves need their levels');
  // A tampered id does not survive: the id is the numbers'.
  const tampered = sanitizeRollFrameForSettings({ rollId: 'r', locked: true, channelData, layers: { curves: { ...curves, id: 'forged' }, channelData: under } });
  assert.equal(tampered.layers.curves.id, curves.id);
}

// ---- a measurement of another positive is dropped with what it set ---------------
{
  const analysis = { version: 1, fog: [0.1, 0.1, 0.1], white: [0.9, 0.9, 0.9], median: 0.2, exposureStops: -1 };
  const measured = defaultExpiredRescueParams(analysis);
  const settings = dropExpiredMeasurement({ expiredAnalysis: analysis, expiredBrightness: measured.expiredBrightness, expiredContrast: 37, expiredContrastUserOverride: true });
  assert.equal(settings.expiredAnalysis, null);
  assert.equal(settings.expiredBrightness, EXPIRED_RESCUE_DEFAULTS.expiredBrightness, 'the measured brightness goes with the measurement');
  assert.equal(settings.expiredContrast, 37, 'what the user set stays');
  const none = { expiredAnalysis: null, expiredBrightness: 12 };
  assert.equal(dropExpiredMeasurement(none), none); assert.equal(none.expiredBrightness, 12);
}

console.log('layerCurves.conversion.test.mjs passed');
