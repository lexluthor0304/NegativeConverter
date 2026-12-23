// Standalone Node test for expiredRescue.js - run with:
// node negative2positive/src/pipeline/expiredRescue.test.mjs
//
// A synthetic scene is "aged" the way an expired roll ages a positive (fog,
// per-channel range loss, per-layer gamma, a crossover) and the rescue has
// to bring the neutral ramp back while coloured patches keep their colour.

import assert from 'node:assert/strict';
import {
  analyzeExpiredFilm, applyExpiredTone, buildExpiredRescueCurves, buildExpiredRescueStages, defaultExpiredRescueParams,
  describeExpiredAnalysis, isExpiredAnalysis, isIdentityExpiredCurves, sanitizeExpiredAnalysis, sanitizeExpiredRescueParams,
  aggregateExpiredRoll, attachExpiredRoll, sanitizeExpiredRoll,
  EXPIRED_RESCUE_DEFAULTS, EXPIRED_RESCUE_KEYS, EXPIRED_ROLL_MIN_FRAMES
} from './expiredRescue.js';
import { applyAdjustmentsToPixels, computeAdjustmentParams, isIdentityAdjustmentParams } from './pixelAdjustments.js';
import { applyAdjustmentsToPixels16 } from './pixelAdjustments16.js';

const W = 256;
const H = 96;
const identity = Uint8Array.from({ length: 256 }, (_, v) => v);
const baseSettings = { curves: { r: identity, g: identity, b: identity }, wbR: 1, wbG: 1, wbB: 1, exposure: 0, contrast: 0, highlights: 0, shadows: 0, temperature: 0, tint: 0, saturation: 0, vibrance: 0, cyan: 0, magenta: 0, yellow: 0, look: null };

// The scene: mostly a neutral ramp (a grey world with texture), a few strongly
// coloured patches the balance must not neutralise, and dark shadows.
function makeScene() {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      let r; let g; let b;
      if (y < 64) {
        const v = Math.round(255 * Math.pow(x / (W - 1), 1.1));
        const texture = ((x * 7 + y * 13) % 11) - 5;
        r = v + texture; g = v + texture; b = v + texture;
      } else if (x < 96) {
        r = 190; g = 110; b = 40; // an orange cat
      } else if (x < 176) {
        r = 60; g = 140; b = 50; // grass
      } else {
        r = 30; g = 30; b = 30; // a dark corner
      }
      data[o] = Math.max(0, Math.min(255, r));
      data[o + 1] = Math.max(0, Math.min(255, g));
      data[o + 2] = Math.max(0, Math.min(255, b));
      data[o + 3] = 255;
    }
  }
  return { width: W, height: H, data };
}

// Ageing model per channel: fog lifts the black point, the top of the range
// drops, the gamma changes per layer, and a crossover leans the shadows green
// and the highlights magenta.
const AGE = {
  fog: [0.30, 0.36, 0.42],
  top: [0.86, 0.76, 0.90],
  gamma: [0.85, 1.05, 0.95]
};
function age(scene, { crossover = true } = {}) {
  const out = new Uint8ClampedArray(scene.data.length);
  for (let i = 0; i < out.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const x = scene.data[i + c] / 255;
      let y = AGE.fog[c] + (AGE.top[c] - AGE.fog[c]) * Math.pow(x, AGE.gamma[c]);
      // crossover: green up in the shadows (peak at 0.2, gone by 0.4), red and
      // blue up in the highlights (peak at 0.8, gone by 1)
      if (crossover && c === 1 && x < 0.4) { const t = x / 0.4; y += 0.06 * 4 * t * (1 - t); }
      if (crossover && c !== 1 && x > 0.6) { const t = (x - 0.6) / 0.4; y += 0.05 * 4 * t * (1 - t); }
      out[i + c] = Math.round(Math.max(0, Math.min(1, y)) * 255);
    }
    out[i + 3] = 255;
  }
  return { width: W, height: H, data: out };
}

function applyStages(image, stages) {
  const out = new Uint8ClampedArray(image.data.length);
  const px = new Float32Array(3);
  for (let i = 0; i < out.length; i += 4) {
    px[0] = image.data[i]; px[1] = image.data[i + 1]; px[2] = image.data[i + 2];
    applyExpiredTone(stages, px);
    out[i] = Math.round(px[0]); out[i + 1] = Math.round(px[1]); out[i + 2] = Math.round(px[2]); out[i + 3] = 255;
  }
  return { width: W, height: H, data: out };
}

// Mean absolute error against the original, over the neutral ramp only.
function rampError(image, scene) {
  let sum = 0; let n = 0;
  for (let y = 4; y < 60; y++) for (let x = 8; x < W - 8; x++) {
    const o = (y * W + x) * 4;
    for (let c = 0; c < 3; c++) { sum += Math.abs(image.data[o + c] - scene.data[o + c]); n++; }
  }
  return sum / n;
}
// How far the ramp is from neutral: mean spread between channels.
function rampChroma(image) {
  let sum = 0; let n = 0;
  for (let y = 4; y < 60; y++) for (let x = 8; x < W - 8; x++) {
    const o = (y * W + x) * 4;
    sum += Math.max(image.data[o], image.data[o + 1], image.data[o + 2]) - Math.min(image.data[o], image.data[o + 1], image.data[o + 2]);
    n++;
  }
  return sum / n;
}
function patchMean(image, x0, x1) {
  const acc = [0, 0, 0]; let n = 0;
  for (let y = 70; y < 90; y++) for (let x = x0; x < x1; x++) {
    const o = (y * W + x) * 4;
    acc[0] += image.data[o]; acc[1] += image.data[o + 1]; acc[2] += image.data[o + 2]; n++;
  }
  return acc.map((v) => v / n);
}

const scene = makeScene();
const aged = age(scene);
const full = { ...EXPIRED_RESCUE_DEFAULTS, expiredEnabled: true, expiredLevels: 100, expiredNeutralize: 100, expiredCrossover: 100, expiredBrightness: 0, expiredContrast: 0 };

// 0. Fog, range loss and per-layer gamma alone (no crossover): the colour
//    comes back neutral and the tone close.
{
  const plain = age(scene, { crossover: false });
  const measured = analyzeExpiredFilm(plain, { borderBuffer: 0 });
  assert.ok(measured, 'plain ageing measured');
  assert.ok(measured.lumLow > 0.25 && measured.lumLow < 0.45, `luminance fog measured (${measured.lumLow})`);
  assert.ok(measured.lean[2] > measured.lean[0], `the blue layer's heavier fog reads as a blue lean (${measured.lean})`);
  const back = applyStages(plain, buildExpiredRescueStages({ ...full, expiredAnalysis: measured }));
  // The lawn and the cat share the ramp's midtone bands and, under the fog,
  // its chroma; the ramp comes most of the way back (see the note in 2).
  assert.ok(rampChroma(back) < 13 && rampChroma(back) < rampChroma(plain) * 0.5, `neutral again (${rampChroma(plain).toFixed(1)} -> ${rampChroma(back).toFixed(1)})`);
  const error = rampError(back, scene);
  assert.ok(error < rampError(plain, scene) * 0.35 && error < 14, `tone comes back (${rampError(plain, scene).toFixed(1)} -> ${error.toFixed(1)})`);
}

// 1. The analysis measures what the ageing did.
const analysis = analyzeExpiredFilm(aged, { borderBuffer: 0 });
assert.ok(analysis, 'analysis produced');
assert.ok(isExpiredAnalysis(analysis));
assert.equal(analysis.bits, 8);
assert.equal(analysis.bands.length, 8);
assert.ok(analysis.bands.filter(Boolean).length >= 6, 'most bands are populated');
for (const band of analysis.bands) if (band) assert.ok(band.share > 0 && band.lum >= 0 && band.lum <= 1 && band.mean.length === 3);

const info = describeExpiredAnalysis(analysis);
assert.ok(info.fogPercent >= 25 && info.fogPercent <= 45, `fog percent ${info.fogPercent}`);
assert.ok(info.rangePercent < 65, `range percent ${info.rangePercent}`);
assert.ok(info.cast === null || ['red', 'yellow', 'green', 'cyan', 'blue', 'magenta'].includes(info.cast));
assert.equal(info.shadowCast, 'green');
assert.equal(info.highlightCast, 'magenta');
assert.ok(info.crossoverPercent >= 4, `crossover strength reported (${info.crossoverPercent}%)`);
assert.equal(typeof info.exposureStops, 'number');
assert.equal(info.hasSpatial, false);

// 2. Full-strength stages bring the neutral ramp back and keep colours.
const stages = buildExpiredRescueStages({ ...full, expiredAnalysis: analysis });
assert.ok(stages && stages.offsets instanceof Float32Array && stages.tone.length === 256 && stages.composed === null, 'colour offsets plus a shared tone curve');
for (let v = 1; v < 256; v++) assert.ok(stages.tone[v] >= stages.tone[v - 1], `tone curve monotonic at ${v}`);
assert.ok(stages.tone[0] <= 1 && stages.tone[255] >= 250, 'tone curve spans the range');
const rescued = applyStages(aged, stages);
const errorBefore = rampError(aged, scene);
const errorAfter = rampError(rescued, scene);
assert.ok(errorAfter < errorBefore * 0.4, `ramp error ${errorBefore.toFixed(1)} -> ${errorAfter.toFixed(1)}`);
// The lawn shares the ramp's midtone band and, under the fog, its chroma;
// what is neutral there is a judgement the statistics cannot make alone, so
// the ramp is asked to come most of the way back rather than all of it.
const chromaBefore = rampChroma(aged);
const chromaAfter = rampChroma(rescued);
assert.ok(chromaAfter < 13 && chromaAfter < chromaBefore * 0.5, `ramp is neutral again (${chromaBefore.toFixed(1)} -> ${chromaAfter.toFixed(1)})`);
const cat = patchMean(rescued, 0, 96);
const grass = patchMean(rescued, 96, 176);
assert.ok(cat[0] > cat[1] + 40 && cat[1] > cat[2] + 30, `the orange patch stays orange: ${cat.map((v) => v.toFixed(0))}`);
assert.ok(grass[1] > grass[0] + 40 && grass[1] > grass[2] + 40, `the green patch stays green: ${grass.map((v) => v.toFixed(0))}`);

// 3. Strength zero everywhere is the identity; disabled or unmeasured is null.
const off = buildExpiredRescueStages({ ...full, expiredAnalysis: analysis, expiredLevels: 0, expiredNeutralize: 0, expiredCrossover: 0, expiredBrightness: 0, expiredContrast: 0 });
assert.equal(off.offsets, null, 'zero colour strengths leave the colour alone');
assert.ok(isIdentityExpiredCurves(off.composed), 'zero tone strengths leave the tone alone');
assert.equal(buildExpiredRescueStages({ ...full, expiredAnalysis: analysis, expiredEnabled: false }), null);
assert.equal(buildExpiredRescueStages({ ...full, expiredAnalysis: null }), null);
assert.equal(buildExpiredRescueStages({ ...full, expiredAnalysis: { version: 99 } }), null);
assert.equal(buildExpiredRescueCurves({ ...full, expiredAnalysis: null }), null);
// Partial strengths sit between the two.
const half = applyStages(aged, buildExpiredRescueStages({ ...full, expiredAnalysis: analysis, expiredLevels: 50, expiredNeutralize: 50, expiredCrossover: 50 }));
const chromaHalf = rampChroma(half);
assert.ok(chromaHalf < chromaBefore && chromaHalf > chromaAfter, `half strength lands between: ${chromaBefore.toFixed(1)} > ${chromaHalf.toFixed(1)} > ${chromaAfter.toFixed(1)}`);
// Brightness lifts the midtones, contrast steepens around the middle, both monotone.
const lifted = buildExpiredRescueStages({ ...full, expiredAnalysis: analysis, expiredBrightness: 40 });
const midInput = stages.tone.findIndex((v) => v >= 127);
assert.ok(midInput > 8 && midInput < 247, `mid-grey input found at ${midInput}`);
assert.ok(lifted.tone[midInput] > stages.tone[midInput] + 10, 'brightness lifts the midtones');
const punchy = buildExpiredRescueStages({ ...full, expiredAnalysis: analysis, expiredContrast: 60 });
assert.ok(punchy.tone[midInput + 8] - punchy.tone[midInput - 8] > stages.tone[midInput + 8] - stages.tone[midInput - 8], 'contrast steepens the middle');
assert.ok(punchy.tone[0] <= 1 && punchy.tone[255] >= 254, 'contrast keeps the end points');
// The colour offsets keep every pixel's luminance: neutralising does not darken or lighten.
{
  const px = new Float32Array(3);
  const colourOnly = buildExpiredRescueStages({ ...full, expiredAnalysis: analysis, expiredLevels: 0, expiredBrightness: 0, expiredContrast: 0 });
  let drift = 0; let n = 0;
  for (let y = 10; y < 60; y += 5) for (let x = 20; x < W - 20; x += 7) {
    const o = (y * W + x) * 4;
    const before = 0.2126 * aged.data[o] + 0.7152 * aged.data[o + 1] + 0.0722 * aged.data[o + 2];
    px[0] = aged.data[o]; px[1] = aged.data[o + 1]; px[2] = aged.data[o + 2];
    applyExpiredTone(colourOnly, px);
    drift += Math.abs(0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2] - before); n++;
  }
  assert.ok(drift / n < 3, `luminance kept through the colour stage (${(drift / n).toFixed(2)})`);
}

// 4. Defaults: a dark scene gets a brightness lift, a flat one more contrast.
const defaults = defaultExpiredRescueParams(analysis);
assert.equal(defaults.expiredEnabled, true);
assert.equal(defaults.expiredNeutralize, 100);
assert.equal(defaults.expiredCrossover, 100);
assert.ok(defaults.expiredContrast >= 10 && defaults.expiredContrast <= 45);
assert.ok(defaults.expiredBrightness >= -25 && defaults.expiredBrightness <= 60);
const dark = defaultExpiredRescueParams({ ...analysis, leveledMedian: 0.18 });
assert.ok(dark.expiredBrightness >= 40, `underexposed midtones lift brightness: ${dark.expiredBrightness}`);
const bright = defaultExpiredRescueParams({ ...analysis, leveledMedian: 0.6 });
assert.ok(bright.expiredBrightness < 0, `bright midtones pull back: ${bright.expiredBrightness}`);
assert.deepEqual(defaultExpiredRescueParams(null), { ...EXPIRED_RESCUE_DEFAULTS, expiredEnabled: true });

// 4b. On a print the exposure and the contrast are the print's: only color is corrected, and
// with a measure that leaves the scene its own.
{
  const print = { filmType: 'color', coreColorModel: 'print' };
  const printed = analyzeExpiredFilm(aged, { borderBuffer: 0, settings: print });
  assert.deepEqual(printed, { ...analysis, printed: true }, 'measured alike');
  for (const settings of [undefined, { ...print, filmType: 'positive' }, { ...print, coreColorModel: 'standard' }]) {
    assert.deepEqual(analyzeExpiredFilm(aged, { borderBuffer: 0, settings }), analysis);
  }
  assert.equal(analyzeExpiredFilm(aged, { borderBuffer: 0, settings: { filmType: 'bw', coreColorModel: 'print-warm' } }).printed, true);
  assert.equal(sanitizeExpiredAnalysis(JSON.parse(JSON.stringify(printed))).printed, true, 'a saved recipe keeps it');
  assert.ok(!('printed' in sanitizeExpiredAnalysis(analysis)));
  const own = defaultExpiredRescueParams({ ...printed, leveledMedian: 0.18 });
  assert.deepEqual([own.expiredBrightness, own.expiredContrast], [0, 0]);
  const stages = buildExpiredRescueStages({ ...own, expiredAnalysis: printed });
  assert.ok(stages.tone.every((v, i) => Math.abs(v - i) < 1e-3), 'the tones stay where the print put them');
  const raw = buildExpiredRescueStages({ ...own, expiredAnalysis: analysis });
  const spread = table => Math.max(...table) - Math.min(...table);
  assert.ok(Math.abs(spread(stages.offsets) / spread(raw.offsets) - 0.6) < 0.02, 'three fifths of what a positive gets');
  const info = describeExpiredAnalysis(printed);
  assert.equal(info.printed, true); assert.equal(info.exposureStops, null, 'nothing to say about its midtones');
  assert.equal(info.cast, describeExpiredAnalysis(analysis).cast);
}

// 5. Sanitisers: ranges, fallbacks and damaged input.
assert.deepEqual(sanitizeExpiredRescueParams({}), { ...EXPIRED_RESCUE_DEFAULTS });
assert.deepEqual(sanitizeExpiredRescueParams({ expiredLevels: 500, expiredBrightness: -900, expiredContrast: 'x', expiredEnabled: true, expiredLocalContrast: 130 }, { expiredContrast: 33 }),
  { expiredEnabled: true, expiredLevels: 100, expiredNeutralize: 100, expiredCrossover: 100, expiredBrightness: -100, expiredContrast: 33, expiredUnevenFog: 100, expiredLocalContrast: 100 });
assert.equal(sanitizeExpiredRescueParams({}, { expiredEnabled: true }).expiredEnabled, true);
assert.deepEqual(EXPIRED_RESCUE_KEYS, ['expiredEnabled', 'expiredLevels', 'expiredNeutralize', 'expiredCrossover', 'expiredBrightness', 'expiredContrast', 'expiredUnevenFog', 'expiredLocalContrast']);
assert.equal(sanitizeExpiredAnalysis(null), null);
assert.equal(sanitizeExpiredAnalysis({ ...analysis, version: 1 }), null, 'an older measurement is re-measured, not trusted');
assert.equal(sanitizeExpiredAnalysis({ ...analysis, bands: analysis.bands.slice(1) }), null);
assert.ok(sanitizeExpiredAnalysis({ ...analysis, bands: analysis.bands.map((b) => (b ? { ...b, mean: [0.5] } : b)) }).bands.every((b) => b === null), 'damaged bands drop out one by one');
const clamped = sanitizeExpiredAnalysis({ ...analysis, lean: [9, -9, 0], lumLow: 0.5, lumHigh: 0.51 });
assert.deepEqual(clamped.lean, [1, -1, 0]);
assert.deepEqual([clamped.lumLow, clamped.lumHigh], [0, 1], 'a collapsed range is left alone');
const roundTrip = JSON.parse(JSON.stringify(analysis));
assert.deepEqual(sanitizeExpiredAnalysis(roundTrip), sanitizeExpiredAnalysis(analysis), 'survives JSON (project files, recipes)');

// 6. Too small a sample or a flat image yields no analysis rather than nonsense.
assert.equal(analyzeExpiredFilm({ width: 10, height: 10, data: new Uint8ClampedArray(400).fill(120) }), null);
const flat = analyzeExpiredFilm({ width: 64, height: 64, data: new Uint8ClampedArray(64 * 64 * 4).fill(140) });
assert.ok(flat, 'a flat frame still measures');
assert.deepEqual([flat.lumLow, flat.lumHigh], [0, 1]);
const flatStages = buildExpiredRescueStages({ ...full, expiredAnalysis: flat });
assert.equal(flatStages.offsets, null, 'a neutral frame gets no colour offsets');
assert.ok(isIdentityExpiredCurves(flatStages.composed), 'nothing to fix, nothing changed');

// 7. 16-bit input (a plane, or attached as __image16) measures the same scene.
const plane = new Uint16Array(aged.data.length);
for (let i = 0; i < plane.length; i++) plane[i] = aged.data[i] * 257;
const analysis16 = analyzeExpiredFilm({ width: W, height: H, data: plane }, { borderBuffer: 0 });
assert.equal(analysis16.bits, 16);
assert.ok(Math.abs(analysis16.lumLow - analysis.lumLow) < 0.01);
for (let c = 0; c < 3; c++) assert.ok(Math.abs(analysis16.lean[c] - analysis.lean[c]) < 0.01);
const attached = analyzeExpiredFilm({ width: W, height: H, data: aged.data, __image16: { width: W, height: H, data: plane } }, { borderBuffer: 0 });
assert.equal(attached.bits, 16);
// A region restricts the sample: the orange patch alone leans warm.
const patch = analyzeExpiredFilm(aged, { region: { left: 0, top: 64, width: 96, height: 32 }, maxSamples: 1000 });
assert.ok(patch && patch.lean[0] > patch.lean[2] + 0.1, `region limits the measurement: ${patch && patch.lean}`);
assert.ok(patch.samples <= 1300 && patch.samples >= 400, `maxSamples bounds the stride (${patch.samples})`);

// 8. Through the adjustment stage: the rescue is the first thing applied and
//    runs per pixel (the colour offsets depend on luminance), the 16-bit
//    path agrees, and it is never mistaken for an identity.
{
  const settings = { ...baseSettings, ...full, expiredAnalysis: analysis };
  const params = computeAdjustmentParams(settings, { width: W, height: H });
  assert.equal(params.doRescue, true);
  assert.equal(params.doRescuePixel, true);
  assert.equal(params.doRescueSpatial, false);
  assert.equal(isIdentityAdjustmentParams(params), false);
  const out = new Uint8ClampedArray(aged.data.length);
  applyAdjustmentsToPixels(aged.data, out, W * H, params, 'full');
  let worst = 0;
  for (let i = 0; i < out.length; i += 4) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(out[i + c] - rescued.data[i + c]));
  assert.ok(worst <= 1, `per-pixel path matches the stages (${worst})`);
  // With saturation on the same per-pixel path continues into HSL.
  const hslParams = computeAdjustmentParams({ ...settings, saturation: 0.0001 });
  const hslOut = new Uint8ClampedArray(aged.data.length);
  applyAdjustmentsToPixels(aged.data, hslOut, W * H, hslParams, 'full');
  worst = 0;
  for (let i = 0; i < out.length; i += 4) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(hslOut[i + c] - rescued.data[i + c]));
  assert.ok(worst <= 2, `HSL path matches the stages (${worst})`);
  // 16-bit
  const out16 = new Uint16Array(plane.length);
  applyAdjustmentsToPixels16(plane, out16, W * H, params);
  worst = 0;
  for (let i = 0; i < out16.length; i += 4) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs((out16[i + c] >>> 8) - rescued.data[i + c]));
  assert.ok(worst <= 2, `16-bit path agrees with 8-bit (${worst})`);
  // Exactly the stages: with every other control neutral, both kernels give
  // what applyExpiredTone gives through a Float32Array (the inline tone path
  // must not move a single sample).
  {
    const px = new Float32Array(3);
    for (let i = 0; i < out.length; i += 4) {
      px[0] = aged.data[i]; px[1] = aged.data[i + 1]; px[2] = aged.data[i + 2];
      applyExpiredTone(params.rescueStages, px);
      for (let c = 0; c < 3; c++) {
        const v = px[c] < 0 ? 0 : px[c] > 255 ? 255 : px[c];
        assert.equal(out[i + c], (v + 0.5) | 0, `8-bit sample ${i + c} is the stage's`);
      }
      px[0] = plane[i] * (255 / 65535); px[1] = plane[i + 1] * (255 / 65535); px[2] = plane[i + 2] * (255 / 65535);
      applyExpiredTone(params.rescueStages, px);
      for (let c = 0; c < 3; c++) {
        const v = px[c] < 0 ? 0 : px[c] > 255 ? 255 : px[c];
        assert.equal(out16[i + c], Math.round(v * (65535 / 255)), `16-bit sample ${i + c} is the stage's`);
      }
    }
  }
  // A genuine 16-bit ramp keeps far more than 256 levels.
  const ramp16 = new Uint16Array(W * 4 * 4);
  for (let x = 0; x < W * 4; x++) {
    const v = Math.round((AGE.fog[0] + (AGE.top[0] - AGE.fog[0]) * (x / (W * 4 - 1))) * 65535);
    ramp16[x * 4] = v; ramp16[x * 4 + 1] = v; ramp16[x * 4 + 2] = v; ramp16[x * 4 + 3] = 65535;
  }
  const ramp16Out = new Uint16Array(ramp16.length);
  applyAdjustmentsToPixels16(ramp16, ramp16Out, W * 4, params);
  const levels = new Set();
  for (let x = 0; x < W * 4; x++) levels.add(ramp16Out[x * 4]);
  assert.ok(levels.size > 600, `16-bit output keeps fine levels (${levels.size})`);
  // A neutral measurement composes into the LUT fast path.
  const flatParams = computeAdjustmentParams({ ...baseSettings, ...full, expiredAnalysis: flat, expiredLevels: 100, expiredContrast: 30 });
  assert.equal(flatParams.doRescue, true);
  assert.equal(flatParams.doRescuePixel, false);
  assert.ok(flatParams.rescueR && flatParams.rescueR[128] !== 128, 'the tone curve reaches the LUT path');
  // Off means the stage is untouched.
  const offParams = computeAdjustmentParams({ ...settings, expiredEnabled: false });
  assert.equal(offParams.doRescue, false);
  assert.equal(isIdentityAdjustmentParams(offParams), true);
}

// 9. A roll: the frames share one ageing and differ in what they show. What
//    they agree on corrects the frame that cannot tell on its own.
{
  // Frames of one roll. `ramp` frames show neutrals at every density (with a
  // patch of their own colour); the lawn, the sky and the night scene do not.
  const frame = (paint) => {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      const [r, g, b] = paint(x, y);
      data[o] = Math.max(0, Math.min(255, r)); data[o + 1] = Math.max(0, Math.min(255, g)); data[o + 2] = Math.max(0, Math.min(255, b)); data[o + 3] = 255;
    }
    return { width: W, height: H, data };
  };
  const texture = (x, y) => ((x * 7 + y * 13) % 11) - 5;
  const ramp = (patch, gamma) => frame((x, y) => {
    if (y >= 64 && x < 128) return patch;
    const v = Math.round(255 * Math.pow(x / (W - 1), gamma)) + texture(x, y);
    return [v, v, v];
  });
  const shade = (x, y) => 0.35 + 0.65 * (((x * 5 + y * 3) % 29) / 28);
  // Grass fills the frame: every density from the shade between the blades
  // to the sunlit tips is green, with a sliver of dark earth.
  const lawn = frame((x, y) => (y > 90 ? [22, 20, 18] : [70, 150, 50].map((v) => v * 1.5 * shade(x, y))));
  // A clear sky over a dark skyline: the bright densities are all blue.
  const sky = frame((x, y) => (y > 76 ? [26, 26, 28] : [90 + y, 140 + y * 0.8, 235].map((v) => v * (0.75 + 0.25 * shade(x, y)))));
  // Night: dark neutrals and a few lamps.
  const night = frame((x, y) => ((x * 31 + y * 17) % 97 === 0 ? [235, 235, 230] : [14, 14, 14].map((v) => v + ((x * 3 + y * 5) % 23))));
  const scenes = { street: scene, market: ramp([200, 60, 50], 0.9), harbour: ramp([40, 90, 180], 1.3), wall: ramp([170, 150, 60], 1.0), lawn, sky, night };
  const names = Object.keys(scenes);
  const agedFrames = Object.fromEntries(names.map((name) => [name, age(scenes[name])]));
  const own = Object.fromEntries(names.map((name) => [name, analyzeExpiredFilm(agedFrames[name], { borderBuffer: 0 })]));
  for (const name of names) assert.ok(own[name], `${name} measured`);
  const mean = (image, x0, y0, x1, y1) => {
    const acc = [0, 0, 0]; let n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * W + x) * 4; acc[0] += image.data[o]; acc[1] += image.data[o + 1]; acc[2] += image.data[o + 2]; n++; }
    return acc.map((v) => v / n);
  };
  const settingsOf = (measured) => ({ ...defaultExpiredRescueParams(measured), expiredAnalysis: measured });
  const rescue = (name, measured) => applyStages(agedFrames[name], buildExpiredRescueStages(settingsOf(measured)));

  // The record: needs enough frames, is plain data, and is not moved by a
  // record the frames already carry.
  assert.equal(aggregateExpiredRoll(names.slice(0, EXPIRED_ROLL_MIN_FRAMES - 1).map((name) => own[name])), null, 'two frames are not a roll');
  assert.equal(aggregateExpiredRoll(null), null);
  assert.equal(aggregateExpiredRoll([null, { version: 99 }, own.street]), null, 'unmeasured frames do not count');
  const roll = aggregateExpiredRoll(names.map((name) => own[name]));
  assert.ok(roll && roll.frames === names.length && roll.lean.length === 17 && roll.lean.every((node) => node.length === 3), 'a roll record');
  assert.deepEqual(sanitizeExpiredRoll(JSON.parse(JSON.stringify(roll))), roll, 'survives JSON');
  assert.equal(sanitizeExpiredRoll({ ...roll, version: 9 }), null);
  assert.equal(sanitizeExpiredRoll({ ...roll, lean: roll.lean.slice(1) }), null);
  assert.equal(sanitizeExpiredRoll({ ...roll, frames: 2 }), null);
  const matched = Object.fromEntries(names.map((name) => [name, attachExpiredRoll(own[name], roll)]));
  assert.deepEqual(aggregateExpiredRoll(names.map((name) => matched[name])), roll, 'the record is taken from the frames\' own measurements');
  assert.deepEqual(sanitizeExpiredAnalysis(matched.lawn).roll, roll, 'the record is stored with the measurement');
  assert.deepEqual(sanitizeExpiredAnalysis(JSON.parse(JSON.stringify(matched.lawn))), sanitizeExpiredAnalysis(matched.lawn));
  assert.deepEqual(attachExpiredRoll(matched.lawn, null), own.lawn, 'and comes off again');
  assert.deepEqual(attachExpiredRoll(own.lawn, { version: 9 }), own.lawn, 'something else is not attached');
  assert.equal(describeExpiredAnalysis(own.lawn).rollFrames, 0);
  assert.equal(describeExpiredAnalysis(matched.lawn).rollFrames, names.length);
  // The roll's fog is what the frames with real blacks show.
  assert.ok(roll.lumLow > 0.25 && roll.lumLow < 0.45, `the roll's fog floor (${roll.lumLow})`);
  assert.ok(roll.lean[2][1] > roll.lean[2][0] + 0.02, `shadows lean green over the roll (${roll.lean[2]})`);

  // The lawn alone: its greens are the only thing at their density, so they
  // are read as a cast and go grey. With the roll they stay green.
  const lawnAlone = mean(rescue('lawn', own.lawn), 16, 8, W - 16, 80);
  const lawnMatched = mean(rescue('lawn', matched.lawn), 16, 8, W - 16, 80);
  assert.ok(lawnAlone[1] - Math.max(lawnAlone[0], lawnAlone[2]) < 25, `alone, the lawn loses its green: ${lawnAlone.map((v) => v.toFixed(0))}`);
  assert.ok(lawnMatched[1] > lawnMatched[0] + 40 && lawnMatched[1] > lawnMatched[2] + 50, `with the roll the lawn is green: ${lawnMatched.map((v) => v.toFixed(0))}`);
  // The sky alone goes pale; with the roll it is blue.
  const skyAlone = mean(rescue('sky', own.sky), 16, 8, W - 16, 60);
  const skyMatched = mean(rescue('sky', matched.sky), 16, 8, W - 16, 60);
  assert.ok(skyMatched[2] - skyMatched[0] > (skyAlone[2] - skyAlone[0]) + 25 && skyMatched[2] > skyMatched[0] + 60,
    `the sky keeps its blue with the roll: ${skyAlone.map((v) => v.toFixed(0))} -> ${skyMatched.map((v) => v.toFixed(0))}`);
  // A frame that could tell on its own still comes back neutral.
  const streetMatched = rescue('street', matched.street);
  assert.ok(rampChroma(streetMatched) < 13, `the ramp is neutral with the roll (${rampChroma(streetMatched).toFixed(1)})`);
  const cat = patchMean(streetMatched, 0, 96);
  assert.ok(cat[0] > cat[1] + 40 && cat[1] > cat[2] + 30, `and its orange patch is orange: ${cat.map((v) => v.toFixed(0))}`);

  // Tone: lost speed is the roll's, so every frame takes the same lift and a
  // night scene is not brightened into day; a frame without a true black is
  // not stretched to one.
  const nightAlone = defaultExpiredRescueParams(own.night);
  const nightMatched = defaultExpiredRescueParams(matched.night);
  assert.ok(nightAlone.expiredBrightness >= 40, `alone, the night scene is lifted (${nightAlone.expiredBrightness})`);
  assert.equal(nightMatched.expiredBrightness, defaultExpiredRescueParams(matched.street).expiredBrightness, 'one brightness for the roll');
  assert.ok(nightMatched.expiredBrightness < nightAlone.expiredBrightness - 15, `with the roll it stays a night scene (${nightMatched.expiredBrightness})`);
  const mist = age(frame((x, y) => { const v = 120 + ((x * 7 + y * 13) % 60); return [v, v, v + 3]; }));
  const mistOwn = analyzeExpiredFilm(mist, { borderBuffer: 0 });
  const span = (measured) => { const info = describeExpiredAnalysis(measured); return info.rangePercent; };
  assert.ok(span(attachExpiredRoll(mistOwn, roll)) > span(mistOwn) + 15, `the roll's levels are wider than the mist's own (${span(mistOwn)} -> ${span(attachExpiredRoll(mistOwn, roll))})`);

  // A roll of the same frame is that frame: its own reading comes through,
  // to within what the record's 17 luminances resolve between a frame's
  // band anchors (under 2 % of the range).
  const same = attachExpiredRoll(own.street, aggregateExpiredRoll([own.street, own.street, own.street]));
  const a = buildExpiredRescueStages({ ...full, expiredAnalysis: own.street });
  const b = buildExpiredRescueStages({ ...full, expiredAnalysis: same });
  let worst = 0;
  for (let i = 0; i < a.offsets.length; i++) worst = Math.max(worst, Math.abs(a.offsets[i] - b.offsets[i]));
  assert.ok(worst < 5, `a roll of one scene leaves the scene's own correction (${worst.toFixed(2)})`);

  // A healthy roll: nothing is shared, so little is done to a frame that only
  // looks cast on its own.
  const fresh = Object.fromEntries(names.map((name) => [name, analyzeExpiredFilm(scenes[name], { borderBuffer: 0 })]));
  const freshRoll = aggregateExpiredRoll(names.map((name) => fresh[name]));
  const maxLean = Math.max(...freshRoll.lean.flat().map(Math.abs));
  assert.ok(maxLean < 0.03, `a healthy roll shares no cast (${maxLean})`);
  const colourOnly = { ...full, expiredLevels: 0 };
  const healthyLawn = (measured) => mean(applyStages(scenes.lawn, buildExpiredRescueStages({ ...colourOnly, expiredAnalysis: measured })), 16, 8, W - 16, 80);
  const before = mean(scenes.lawn, 16, 8, W - 16, 80);
  const distance = (u, v) => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]);
  const harmAlone = distance(healthyLawn(fresh.lawn), before);
  const harmMatched = distance(healthyLawn(attachExpiredRoll(fresh.lawn, freshRoll)), before);
  assert.ok(harmMatched < harmAlone * 0.4, `a healthy lawn is left mostly alone with its roll (${harmAlone.toFixed(1)} -> ${harmMatched.toFixed(1)})`);

  // Through the adjustment stage, 8 and 16 bits, as any other measurement.
  const settings = { ...baseSettings, ...settingsOf(matched.lawn) };
  const params = computeAdjustmentParams(settings, { width: W, height: H });
  assert.equal(params.doRescuePixel, true);
  const out = new Uint8ClampedArray(agedFrames.lawn.data.length);
  applyAdjustmentsToPixels(agedFrames.lawn.data, out, W * H, params, 'full');
  const expected = rescue('lawn', matched.lawn);
  worst = 0;
  for (let i = 0; i < out.length; i += 4) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(out[i + c] - expected.data[i + c]));
  assert.ok(worst <= 1, `the adjustment stage applies the roll's correction (${worst})`);
  const lawn16 = new Uint16Array(agedFrames.lawn.data.length);
  for (let i = 0; i < lawn16.length; i++) lawn16[i] = agedFrames.lawn.data[i] * 257;
  const out16 = new Uint16Array(lawn16.length);
  applyAdjustmentsToPixels16(lawn16, out16, W * H, params);
  worst = 0;
  for (let i = 0; i < out16.length; i += 4) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs((out16[i + c] >>> 8) - expected.data[i + c]));
  assert.ok(worst <= 2, `16-bit path agrees (${worst})`);
}

console.log('expiredRescue.test.mjs passed');
