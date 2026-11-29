// A black-and-white positive (B&W reversal film, a monochrome print) is a
// positive whose channels are mixed to grey before anything reads them: the
// whole-frame and band conversions, 8 and 16 bit, with or without the
// analysis sample, in both positive modes, and Step 3 with the automatic
// colour correction measured on it, all come out R = G = B. The input is a
// camera scan's slide with the tint such scans carry in deep shadows (red
// low, blue high, from the light source and the sensor near its black
// level) and a few coloured patches; the same frame typed a colour positive
// keeps its colour.
import assert from 'node:assert/strict';
globalThis.ImageData = class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
const { convertFrameWithRouter, resolveConversionMode } = await import('./conversionRouter.js');
const { resolveSilverCoreParams, invalidateSilverCoreCache, monochromeConversion } = await import('./silverAdapter.js');
const { convertInBands } = await import('./silverBands.js');
const { analyzeExpiredFilm, fitExpiredSpatial, EXPIRED_RESCUE_DEFAULTS } = await import('./expiredRescue.js');
const { applyAdjustmentsToPixels, computeAdjustmentParams } = await import('../workers/pixelAdjustments.js');
const { applyAdjustmentsToPixels16 } = await import('../workers/pixelAdjustments16.js');

const W = 96, H = 64;
function slide() {
  const data = new Uint16Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const v = 0.002 + 0.5 * Math.pow((x + 1) / W, 2) * (0.6 + 0.4 * y / H);
    // Deep shadows lean cyan-blue, as an M11 scan of FP4 reversal did.
    const shadow = Math.max(0, 1 - v / 0.02);
    let r = v * (1 - 0.09 * shadow), g = v, b = v * (1 + 0.06 * shadow);
    if ((x * 7 + y * 3) % 23 === 0) { r *= 1.4; b *= 0.6; }
    data.set([Math.round(r * 65535), Math.round(g * 65535), Math.round(b * 65535), 65535], i);
  }
  return { width: W, height: H, data };
}

function assertGrey(data, label) {
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] !== data[i + 1] || data[i + 2] !== data[i + 1]) {
      assert.fail(`${label}: pixel ${i / 4} is (${data[i]}, ${data[i + 1]}, ${data[i + 2]})`);
    }
  }
}

function hasColour(data) {
  for (let i = 0; i < data.length; i += 4) if (data[i] !== data[i + 1] || data[i + 2] !== data[i + 1]) return true;
  return false;
}

const mono = { filmType: 'positive', positiveMonochrome: true, borderBuffer: 0 };

// Routing: a positive, mixed to grey, with the mono colour model.
assert.equal(resolveConversionMode(mono), 'positive');
const params = resolveSilverCoreParams('positive', mono);
assert.equal(params.monochrome, true);
assert.equal(params.colorModel, 'mono');
assert.equal(params.imageType, 'positive');
assert.equal(monochromeConversion('positive', params), true);
assert.equal(monochromeConversion('bw', resolveSilverCoreParams('bw', {})), true);
const colour = resolveSilverCoreParams('positive', { filmType: 'positive', borderBuffer: 0 });
assert.equal(colour.monochrome, false, 'a positive without the flag (every older recipe) stays a colour positive');
assert.equal(monochromeConversion('positive', colour), false);
assert.equal(resolveSilverCoreParams('color', { positiveMonochrome: true }).monochrome, false, 'the flag means nothing on a negative');

// Whole frame, both modes, with and without an analysis sample.
const source = slide();
const original = new Uint16Array(source.data);
const reference = { width: W, height: H / 2, data: source.data.slice(0, W * H * 2) };
const outputs = {};
for (const positiveMode of ['correct', 'edit']) {
  for (const sample of [null, reference]) {
    invalidateSilverCoreCache();
    const settings = { ...mono, positiveMode, exposure: 20, contrast: 15, colorModel: 'frontier', temperature: 0 };
    const result = await convertFrameWithRouter({ imageData: source, settings, options: { forceFullProcess: true, ...(sample ? { analysisImageData: sample } : {}) } });
    const label = `${positiveMode}${sample ? ' with sample' : ''}`;
    assertGrey(result.__image16.data, `${label} 16-bit`);
    assertGrey(result.data, `${label} 8-bit`);
    outputs[label] = result;
  }
}
assert.deepEqual(source.data, original, 'the source stays untouched');

// The same frame as a colour positive keeps its colour (the test input has it).
invalidateSilverCoreCache();
const asColour = await convertFrameWithRouter({ imageData: source, settings: { filmType: 'positive', positiveMode: 'correct', borderBuffer: 0 }, options: { forceFullProcess: true } });
assert.ok(hasColour(asColour.__image16.data), 'a colour positive is not desaturated');

// Bands (the export path): grey, and the whole frame's pixels.
for (const count of [1, 3, 5]) {
  invalidateSilverCoreCache();
  const settings = { ...mono, positiveMode: 'correct', exposure: 20, contrast: 15, colorModel: 'frontier' };
  const plane = { width: W, height: H, data: new Uint16Array(source.data) };
  const bands = await convertInBands({ imageData: { width: W, height: H, data: new Uint8ClampedArray(W * H * 4), __image16: plane }, settings, options: { forceFullProcess: true } }, count);
  assertGrey(bands.data16, `${count} bands 16-bit`);
  assertGrey(bands.data8, `${count} bands 8-bit`);
  assert.ok(Buffer.from(bands.data16.buffer).equals(Buffer.from(outputs.correct.__image16.data.buffer)), `${count} bands equal the whole frame`);
}

// Step 3 with the automatic colour correction measured on the converted
// frame, its fog surface included: still grey, 8 and 16 bit.
{
  const converted = outputs.correct;
  const measured = analyzeExpiredFilm(converted, { borderBuffer: 0 });
  assert.ok(measured, 'the rescue measures the B&W positive');
  const low = [0, 1, 2].map(() => Float32Array.from({ length: 8 * 6 }, (_, k) => 0.02 + 0.05 * (k % 8) / 8));
  const spatial = fitExpiredSpatial({ gridWidth: 8, gridHeight: 6, low, mean: new Float32Array(48).fill(0.4), fraction: { left: 0, top: 0, width: 1, height: 1 } });
  const identity = Uint8Array.from({ length: 256 }, (_, v) => v);
  const settings = {
    curves: { r: identity, g: identity, b: identity }, exposure: 0, contrast: 10, highlights: -10, shadows: 20, temperature: 0, tint: 0,
    saturation: 15, vibrance: 20, cyan: 0, magenta: 0, yellow: 0, wbR: 1, wbG: 1, wbB: 1, look: null,
    ...EXPIRED_RESCUE_DEFAULTS, expiredEnabled: true, expiredAnalysis: { ...measured, spatial }
  };
  const step3 = computeAdjustmentParams(settings, { width: W, height: H });
  assert.ok(step3.doRescueSpatial, 'the spatial stage runs');
  const plane16 = new Uint16Array(converted.__image16.data);
  applyAdjustmentsToPixels16(plane16, plane16, W * H, step3, 'full');
  assertGrey(plane16, 'Step 3 with the rescue, 16-bit');
  const plane8 = new Uint8ClampedArray(converted.data);
  applyAdjustmentsToPixels(plane8, plane8, W * H, step3, 'full');
  assertGrey(plane8, 'Step 3 with the rescue, 8-bit');
}
invalidateSilverCoreCache();
console.log('bwPositive: routing, whole-frame and band conversions, both modes, 8/16 bit and Step 3 with the rescue stay R = G = B');
