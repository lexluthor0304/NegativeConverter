// Standalone Node test for layerCurves.js - run with:
// node negative2positive/src/pipeline/layerCurves.test.mjs

import assert from 'node:assert/strict';
import {
  LAYER_MIN_FRAMES, LAYER_NODES, LAYER_MAX_DEPARTURE,
  createLayerHistograms, accumulateLayerHistograms, buildLayerCurves,
  sanitizeLayerCurves, evalLayerCurve, layerCurveLut, describeLayerCurves
} from './layerCurves.js';

// A small deterministic generator (mulberry32).
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The density a layer gives an exposure (log units over the film's
// threshold): a toe, then a straight line.
const fresh = (logE) => 0.6 * Math.log10(1 + Math.pow(10, logE));
// An aged roll: the red layer lost speed (its toe starts 0.25 later), the
// blue layer lost a quarter of its contrast and gained a little fog.
const aged = {
  r: (logE) => fresh(logE - 0.25),
  g: (logE) => fresh(logE),
  b: (logE) => 0.03 + 0.75 * fresh(logE)
};
const healthy = { r: fresh, g: fresh, b: fresh };

const toValue = (density) => Math.max(1, Math.min(65535, Math.round(65535 * Math.pow(10, -density))));

// A frame of `layers` film: blocks of one exposure each. `tint` moves the
// frame's red and blue exposures (a sky, a lawn), `level` its exposure.
function frameOf(layers, seed, { tint = [0, 0], level = 0, size = 96 } = {}) {
  const next = random(seed);
  const data = new Uint16Array(size * size * 4);
  const block = 4;
  for (let by = 0; by < size; by += block) {
    for (let bx = 0; bx < size; bx += block) {
      const logE = -0.4 + 2.0 * next() + level;
      // Most blocks are close to neutral, some are coloured.
      const coloured = next() < 0.3;
      const dr = tint[0] + (coloured ? (next() - 0.5) * 0.5 : (next() - 0.5) * 0.06);
      const db = tint[1] + (coloured ? (next() - 0.5) * 0.5 : (next() - 0.5) * 0.06);
      const r = toValue(layers.r(logE + dr));
      const g = toValue(layers.g(logE));
      const b = toValue(layers.b(logE + db));
      for (let y = by; y < by + block; y++) {
        for (let x = bx; x < bx + block; x++) {
          const i = (y * size + x) * 4;
          data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 65535;
        }
      }
    }
  }
  return { width: size, height: size, data };
}

function histogramsOf(frame) {
  return accumulateLayerHistograms(frame, { left: 0, top: 0, width: frame.width, height: frame.height }, createLayerHistograms());
}

function rollOf(layers, count, options = () => ({})) {
  const frames = [];
  for (let i = 0; i < count; i++) frames.push(histogramsOf(frameOf(layers, 100 + i * 7, options(i))));
  return frames;
}

// The histograms count every pixel once, inside the bounds only.
{
  const frame = frameOf(aged, 1, { size: 32 });
  const all = histogramsOf(frame);
  assert.equal(all.total, 32 * 32);
  assert.equal(all.rg.reduce((a, v) => a + v, 0), 32 * 32);
  assert.equal(all.bg.reduce((a, v) => a + v, 0), 32 * 32);
  const part = accumulateLayerHistograms(frame, { left: 8, top: 8, width: 16, height: 8 }, createLayerHistograms());
  assert.equal(part.total, 16 * 8);
  // A transparent pixel is no film.
  const holed = { ...frame, data: new Uint16Array(frame.data) };
  holed.data[3] = 0;
  assert.equal(accumulateLayerHistograms(holed, { left: 0, top: 0, width: 32, height: 32 }, createLayerHistograms(), { skipTransparent: true }).total, 32 * 32 - 1);
}

// An aged roll: the curves bring a neutral exposure ramp back onto green.
const agedRoll = rollOf(aged, 12);
const curves = buildLayerCurves(agedRoll);
assert.ok(curves, 'an aged roll has curves');
assert.equal(curves.frames, 12);
assert.equal(curves.r.y.length, LAYER_NODES);
assert.equal(curves.b.y.length, LAYER_NODES);
assert.ok(curves.departure.r > 0.02 || curves.departure.b > 0.02);
{
  let before = 0; let after = 0; let n = 0;
  for (let logE = 0; logE <= 1.4; logE += 0.1) {
    const dg = aged.g(logE);
    const dr = aged.r(logE); const db = aged.b(logE);
    before = Math.max(before, Math.abs(dr - dg), Math.abs(db - dg));
    after = Math.max(after, Math.abs(evalLayerCurve(curves.r, dr) - dg), Math.abs(evalLayerCurve(curves.b, db) - dg));
    n++;
  }
  assert.ok(n > 10);
  assert.ok(before > 0.12, `the aged layers disagree (${before})`);
  assert.ok(after < 0.035, `the curves bring them together (${after})`);
}

// A colour stays a colour: a red exposure 0.3 over neutral is still clearly
// off green after the curve.
{
  const logE = 0.8;
  const neutral = evalLayerCurve(curves.r, aged.r(logE));
  const red = evalLayerCurve(curves.r, aged.r(logE + 0.3));
  assert.ok(red - neutral > 0.1, `a red patch keeps its red (${red - neutral})`);
}

// One frame that is all sky (blue exposure up) among twelve hardly moves the roll.
{
  const withSky = rollOf(aged, 12, (i) => (i === 3 ? { tint: [-0.2, 0.4] } : {}));
  const skyCurves = buildLayerCurves(withSky);
  let worst = 0;
  for (let logE = 0.1; logE <= 1.3; logE += 0.1) {
    worst = Math.max(worst, Math.abs(evalLayerCurve(skyCurves.b, aged.b(logE)) - evalLayerCurve(curves.b, aged.b(logE))));
  }
  assert.ok(worst < 0.03, `one coloured frame is outvoted (${worst})`);
}

// A healthy roll is left alone, and so is a roll shot under another light:
// that is a shift of the exposure, a straight line the conversion's levels
// answer.
assert.equal(buildLayerCurves(rollOf(healthy, 12)), null);
{
  const linearOnly = { r: (e) => 0.92 * fresh(e) + 0.08, g: fresh, b: (e) => 1.06 * fresh(e) - 0.02 };
  assert.equal(buildLayerCurves(rollOf(linearOnly, 12)), null);
}

// Too few frames show too little of the film.
assert.equal(buildLayerCurves(agedRoll.slice(0, LAYER_MIN_FRAMES - 1)), null);
assert.ok(buildLayerCurves(agedRoll.slice(0, LAYER_MIN_FRAMES)));
assert.equal(buildLayerCurves([]), null);
assert.equal(buildLayerCurves(null), null);
// Empty frames do not count.
assert.equal(buildLayerCurves([...agedRoll.slice(0, 5), createLayerHistograms(), createLayerHistograms()]), null);

// Every frame weighs the same: a frame four times the size changes nothing.
{
  const big = histogramsOf(frameOf(aged, 100, { size: 192 }));
  const small = histogramsOf(frameOf(aged, 100, { size: 96 }));
  const a = buildLayerCurves([big, ...agedRoll.slice(1)]);
  const b = buildLayerCurves([small, ...agedRoll.slice(1)]);
  for (let i = 0; i < LAYER_NODES; i++) assert.ok(Math.abs(a.r.y[i] - b.r.y[i]) < 0.02);
}

// The curves are monotone, and so are their tables; black stays black.
for (const key of ['r', 'b']) {
  const curve = curves[key];
  for (let i = 1; i < curve.y.length; i++) assert.ok(curve.y[i] >= curve.y[i - 1]);
  const lut = layerCurveLut(1.2, curve);
  assert.equal(lut[0], 0);
  for (let v = 2; v < 65536; v++) assert.ok(lut[v] >= lut[v - 1], `table of ${key} rises at ${v}`);
}
// Green's table is the gain alone.
{
  const lut = layerCurveLut(1.5, null);
  assert.equal(lut[1000], 1500);
  assert.equal(lut[60000], 65535);
}
// Outside the densities the roll showed a curve continues with a bounded slope.
{
  const below = evalLayerCurve(curves.r, curves.r.x0 - 0.2) - evalLayerCurve(curves.r, curves.r.x0);
  const above = evalLayerCurve(curves.r, curves.r.x1 + 0.2) - evalLayerCurve(curves.r, curves.r.x1);
  assert.ok(below <= -0.1 + 1e-9 && below >= -0.4 - 1e-9);
  assert.ok(above >= 0.1 - 1e-9 && above <= 0.4 + 1e-9);
}

// The whole pass on pixels: a neutral ramp of the aged roll comes out with
// its three channels together.
{
  const lutR = layerCurveLut(1, curves.r);
  const lutB = layerCurveLut(1, curves.b);
  let worst = 0;
  for (let logE = 0.1; logE <= 1.3; logE += 0.05) {
    const g = toValue(aged.g(logE));
    const r = lutR[toValue(aged.r(logE))];
    const b = lutB[toValue(aged.b(logE))];
    worst = Math.max(worst, Math.abs(Math.log10(r / g)), Math.abs(Math.log10(b / g)));
  }
  assert.ok(worst < 0.035, `neutral pixels are neutral (${worst})`);
}

// A stored record comes back as it was; its identity follows its numbers.
{
  const stored = JSON.parse(JSON.stringify(curves));
  const restored = sanitizeLayerCurves(stored);
  assert.deepEqual(restored, curves);
  const edited = JSON.parse(JSON.stringify(curves));
  edited.r.y[5] += 0.01;
  edited.r.y[6] += 0.02;
  const other = sanitizeLayerCurves(edited);
  assert.ok(other);
  assert.notEqual(other.id, curves.id);
  assert.equal(sanitizeLayerCurves(null), null);
  assert.equal(sanitizeLayerCurves({ ...stored, version: 99 }), null);
  assert.equal(sanitizeLayerCurves({ ...stored, r: { x0: 1, x1: 0.5, y: [0, 1] } }), null);
  assert.equal(sanitizeLayerCurves({ ...stored, b: { x0: 0, x1: 1, y: [0.5, 0.2] } }), null);
  assert.equal(sanitizeLayerCurves({ ...stored, b: { x0: 0, x1: 1, y: [0.5, 'x'] } }), null);
}

// The diagnosis: the red layer lags in the thin densities, the blue layer
// falls behind in the dense ones.
{
  const told = describeLayerCurves(curves);
  assert.equal(told.frames, 12);
  assert.ok(told.b.dense > told.b.thin, 'blue is lifted more where the film is dense');
  assert.ok(told.r.thin > 0, 'red is lifted where the film is thin');
  assert.equal(describeLayerCurves(null), null);
}

// Bare light and clipped black are not film: with the base's ceiling a
// frame's perforations leave the tables as they are without them.
{
  const film = frameOf(aged, 31);
  const holed = { width: film.width, height: film.height, data: film.data.slice() };
  // A fifth of the frame: bare light (clipped in blue, as after the base's
  // gains), and a strip of holder that is clipped black.
  for (let y = 0; y < 20; y++) for (let x = 0; x < holed.width; x++) holed.data.set([52000, 65535, 65535, 65535], (y * holed.width + x) * 4);
  for (let y = 20; y < 26; y++) for (let x = 0; x < holed.width; x++) holed.data.set([90, 60, 40, 65535], (y * holed.width + x) * 4);
  const bounds = { left: 0, top: 0, width: film.width, height: film.height };
  const ceiling = [toValue(-0.05), toValue(-0.05), toValue(-0.05)].map((v) => Math.min(65535, v));
  // The film of this fixture reaches the base (density 0 is 65535), so the ceiling sits at the top.
  const base = toValue(0.02);
  const limit = [base, base, base];
  const clean = accumulateLayerHistograms(film, { ...bounds, top: 26, height: film.height - 26 }, createLayerHistograms(), { ceiling: limit });
  const kept = accumulateLayerHistograms(holed, bounds, createLayerHistograms(), { ceiling: limit });
  assert.equal(kept.total, clean.total, 'bare light and clipped black are left out');
  assert.deepEqual(kept.rg, clean.rg); assert.deepEqual(kept.bg, clean.bg);
  const all = accumulateLayerHistograms(holed, bounds, createLayerHistograms());
  assert.ok(all.total > kept.total, 'without a ceiling only clipped black is left out');
  assert.equal(all.total, holed.width * (holed.height - 6));
  assert.ok(ceiling.every((v) => v === 65535));
}

// What no film does is not measured as film: a roll whose "layers" are a
// holder and a light source gets no curves at all.
{
  const wild = { r: (logE) => fresh(logE) + (logE > 0.8 ? 0.9 : 0), g: fresh, b: (logE) => (logE > 0.6 ? 0.15 : 1.4 * fresh(logE)) };
  assert.equal(buildLayerCurves(rollOf(wild, 8)), null, 'an implausible departure is nobody\'s curve');
  const unchecked = buildLayerCurves(rollOf(wild, 8), { maxDeparture: Infinity });
  assert.ok(unchecked && Math.max(unchecked.departure.r, unchecked.departure.b) > LAYER_MAX_DEPARTURE, 'and that is the reason');
  assert.ok(LAYER_MAX_DEPARTURE > 0.2 && LAYER_MAX_DEPARTURE < 0.5);
}

console.log('layerCurves.test.mjs passed');
