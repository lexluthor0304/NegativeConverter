// Standalone Node test: node negative2positive/src/silvercore/print/print.test.mjs
// The print model on its own (docs/print-model.md): the film side against a scan
// whose layers are known, the paper's curve, the gray point, the looks and the roll.
import assert from 'node:assert/strict';
import { STOP_DENSITY, baseLevels, cleanCode, cleanLevel, layerLevel, layerStops, sensorLight, toeOf, unmixNegative } from './filmLayers.js';
import { DEEP_CHROMA, EXPOSURE_UNIT, neutralFilters, paperLight, printKnots, printStopsThrough } from './printCurve.js';
import { PRINT_GREYS, accumulateBalanceGrid, createBalanceGrid } from './printBalance.js';
import { checkedPrint, printChannelData } from './printAnalysis.js';
import { PRINT_LOOKS, PRINT_MODEL, isPrintModel, presetOnPrint, withPrintLook } from './printLooks.js';
import { rollPrintData } from './printRoll.js';

const encode = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const code = light => Math.max(0, Math.min(65535, Math.round(encode(light) * 65535)));
const near = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} for ${expected}`);

// The matrices of filmLayers.js, read off its own functions, and their inverses:
// a scan is made by running the model backwards.
const invert = m => {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = c * h - b * i, C = b * f - c * e, det = a * A + d * B + g * C;
  return [A, B, C, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map(v => v / det);
};
const times = (m, v) => [0, 3, 6].map(r => m[r] * v[0] + m[r + 1] * v[1] + m[r + 2] * v[2]);
const BASE = { srgb: [58000, 41000, 26000], camera: [52000, 45000, 33000] };
const ones = [65535, 0, 0];
const black = sensorLight([0, 0, 0])[0];
const sensorColumns = [0, 1, 2].map(c => sensorLight(ones.map((_, k) => (k === c ? 65535 : 0))));
const SENSOR = [0, 1, 2].flatMap(r => sensorColumns.map(column => column[r] - black));
// How the layers' levels answer a density of 0.1 in one of the sensor's channels.
const levelsOf = (codes, base, primaries) => { const data = Uint16Array.from([...codes, 65535]); unmixNegative(data, base, primaries); return [0, 1, 2].map(c => cleanLevel(data[c])); };
const RESPONSE = (() => {
  const base = sensorLight(BASE.camera, 'camera');
  const columns = [0, 1, 2].map(c => levelsOf(base.map((light, k) => code(light * (k === c ? 10 ** -0.4 : 1))), BASE.camera, 'camera').map(level => level / 0.4));
  return [0, 1, 2].flatMap(r => columns.map(column => column[r]));
})();
function scanOf(levels, primaries) {
  const density = times(invert(RESPONSE), levels);
  const sensor = sensorLight(BASE[primaries], primaries).map((light, c) => light * 10 ** -density[c]);
  return (primaries === 'camera' ? sensor : times(invert(SENSOR), sensor)).map(code);
}

// ---- the film side ----
assert.deepEqual(levelsOf(BASE.srgb, BASE.srgb, 'srgb').map(v => Math.abs(v) < 0.02), [true, true, true], 'the film base is level zero in every layer');
for (const primaries of ['srgb', 'camera']) {
  for (const levels of [[1, 1, 1], [3, 3, 3], [5, 5, 5], [4, 3.2, 3.6], [2.5, 4, 3], [6, 6, 6]]) {
    const found = levelsOf(scanOf(levels, primaries), BASE[primaries], primaries);
    levels.forEach((level, c) => near(found[c], level, 0.06, `${primaries} ${levels} layer ${c}`));
  }
}
for (const level of [-2, 0, 1, 4, 9]) near(cleanLevel(cleanCode(level)), level, 0.01, 'the clean negative keeps a level');
{
  // Light held back over part of the frame, in every channel alike, is the same shift in all layers.
  const held = scanOf([4, 4, 4], 'srgb').map(value => code(Math.pow((value / 65535 + 0.055) / 1.055, 2.4) * 0.8));
  const [r, g, b] = levelsOf(held, BASE.srgb, 'srgb');
  assert.ok(r > 4 && Math.max(r, g, b) - Math.min(r, g, b) < 1.1, 'a darker corner stays close to neutral');
}
assert.equal(layerStops(3, 1, false), toeOf(1) + 3);
near(layerStops(9, 1, true), toeOf(1) + 9, 0.001, 'far above the toe the curve is straight');
assert.ok(layerStops(0.1, 0, true) < layerStops(0.1, 0, false), 'near the base the toe is read back');
assert.ok(Number.isFinite(layerStops(-5, 2, true)));
for (const layer of [0, 1, 2]) for (const bare of [true, false]) for (const level of [0.1, 0.6, 2, 7, 30]) near(layerLevel(layerStops(level, layer, bare), layer, bare), level, 1e-6, 'and backwards');
{
  // One colour of a scan read over two bases: the levels differ, and less each base's own they are the same.
  const other = [47000, 39000, 31000], colour = scanOf([4, 3.5, 4.5], 'srgb');
  const seen = [BASE.srgb, other].map(base => levelsOf(colour, base, 'srgb').map((level, c) => level - baseLevels(base)[c]));
  seen[0].forEach((level, c) => near(seen[1][c], level, 0.03, `layer ${c} in the scan's own light`));
}

// ---- the paper ----
near(paperLight(0), 0.18, 0.005, 'an 18% grey');
for (let s = -8; s < 8; s += 0.25) assert.ok(paperLight(s + 0.25) > paperLight(s) && paperLight(s) <= 1);
{
  const greys = [-2.4, -1.1, 0.2, 1.7];
  const curve = printStopsThrough(greys);
  greys.forEach((stops, k) => near(curve(stops), PRINT_GREYS[k], 1e-9, 'through its greys'));
  for (let s = -9; s < 9; s += 0.05) assert.ok(curve(s + 0.05) > curve(s), 'monotone');
}

// ---- a frame ----
// Greys over seven stops with a coloured third: what each dye layer received, in levels.
function frame({ cast = [0, 0, 0], exposure = 0 } = {}, size = 96) {
  const image = { width: size, height: size, data: new Uint16Array(size * size * 4) };
  let seed = 5;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0xffffffff; };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const stops = -3.4 + 5.2 * (((x >> 3) * 5 + (y >> 3) * 3) % 13) / 12 + exposure + (random() - 0.5) * 0.3;
    const colour = (x >> 3) % 4 === 3 ? [[0.5, 0, -0.6], [-0.4, 0.2, 0.3], [-0.5, 0.3, -0.4]][(y >> 3) % 3] : [0, 0, 0];
    const at = (y * size + x) * 4;
    for (let c = 0; c < 3; c++) image.data[at + c] = cleanCode(stops / 1.25 + colour[c] + cast[c] - toeOf(c));
    image.data[at + 3] = 65535;
  }
  return image;
}
function measure(image, base = BASE.srgb, bare = false) {
  const grid = createBalanceGrid({ left: 0, top: 0, width: image.width, height: image.height });
  accumulateBalanceGrid(grid, image, 0);
  return printChannelData(grid, { printBase: base, printBaseBare: bare });
}
const curveAt = (knots, c, level) => {
  const at = (level - cleanLevel(knots.x[c][0])) * 10, k = Math.max(0, Math.min(knots.y[c].length - 2, Math.floor(at)));
  return knots.y[c][k] + (knots.y[c][k + 1] - knots.y[c][k]) * (at - k);
};
const printOf = (channels, settings, stops, cast = [0, 0, 0]) => { const knots = printKnots(channels, settings); return [0, 1, 2].map(c => curveAt(knots, c, stops + cast[c] - toeOf(c))); };
const spreadOf = values => Math.max(...values) - Math.min(...values);
{
  const cast = [0.6, 0, -0.7];
  const plain = measure(frame()), tinted = measure(frame({ cast }));
  assert.equal(plain.length, 3);
  assert.ok(plain.every(c => c.whitePointOrigin < c.blackPointOrigin && c.print.luma.length === PRINT_GREYS.length));
  for (const stops of [-1.6, 0, 1]) {
    const a = printOf(plain, {}, stops / 1.25), b = printOf(tinted, {}, stops / 1.25, cast);
    assert.ok(spreadOf(b) < 0.12, `a cast of the light is balanced at ${stops}: ${b}`);
    a.forEach((value, c) => near(b[c], value, 0.1, `the cast changes the print little at ${stops}`));
  }
  // Exposure is light: 28 units are a stop, and the highlights roll off.
  const middle = printOf(plain, {}, 0)[1], brighter = printOf(plain, { exposure: 1 / EXPOSURE_UNIT }, 0)[1];
  assert.ok(brighter > middle + 0.12 && brighter < 1);
  const knots = printKnots(plain, { exposure: 150 });
  assert.ok(knots.y.every(curve => curve.every((v, k) => v >= 0 && v <= 1 && (!k || v >= curve[k - 1] - 1e-12))), 'never past the paper');
  // Automatic colour off: the average film's balance.
  assert.ok(spreadOf(printOf(tinted, { autoColorLevel: 0 }, 0, cast)) > spreadOf(printOf(tinted, {}, 0, cast)));
}
{
  // A measured film base prints black whatever the filters are.
  const channels = measure(frame({ exposure: 1 }), BASE.srgb, true);
  assert.equal(channels[0].print.bare, true);
  for (const settings of [{}, { cyan: 60, tint: -40, temp: 80 }, { exposure: 60 }]) {
    const knots = printKnots(channels, settings);
    for (let c = 0; c < 3; c++) assert.ok(curveAt(knots, c, 0) < 0.02, 'the film base is black');
  }
  // Film much brighter than the "base" says that it was none.
  assert.equal(measure(frame({ exposure: -4 }), BASE.srgb, true)[0].print.bare, false);
}

// ---- the gray point ----
{
  const channels = measure(frame());
  const settings = { cyan: 4, tint: -3, temp: 10, contrast: 12 };
  const patch = [0.4, 0, -0.5].map((shift, c) => cleanCode(0.2 + shift - toeOf(c)));
  const filters = neutralFilters(channels, settings, patch);
  const moved = { ...settings };
  for (const key of ['cyan', 'tint', 'temp']) moved[key] += filters[key];
  const before = printOf(channels, settings, 0.2, [0.4, 0, -0.5]), after = printOf(channels, moved, 0.2, [0.4, 0, -0.5]);
  assert.ok(spreadOf(before) > 0.1 && spreadOf(after) < 0.002, `the spot prints grey: ${after}`);
  near(after[1], before[1], 0.1, 'at the lightness it had');
  assert.equal(neutralFilters(channels, {}, [0, 1, 2].map(c => cleanCode(9 - toeOf(c)))), null, 'paper white has no colour to correct');
  assert.equal(neutralFilters(channels, {}, [0, 1, 2].map(c => cleanCode(-9 - toeOf(c)))), null, 'nor has black');
}

// ---- the looks and the presets ----
assert.equal(PRINT_LOOKS[0], PRINT_MODEL);
assert.ok(isPrintModel('print-frontier') && !isPrintModel('frontier') && !isPrintModel('toString') && !isPrintModel(undefined));
for (const colorModel of PRINT_LOOKS) {
  const resolved = withPrintLook({ colorModel, contrast: 10, enhancedProfile: 'crystal' }, 'color');
  assert.equal(resolved.colorModel, PRINT_MODEL);
  assert.equal(resolved.toneProfile, PRINT_MODEL);
  assert.equal(resolved.enhancedProfile, 'crystal', 'a profile the person chose stays');
  assert.ok(Math.abs(resolved.contrast - 10) <= 12, 'a look is a small move');
}
assert.equal(withPrintLook({ colorModel: 'print-frontier', enhancedProfile: 'none' }, 'color').enhancedProfile, 'frontier');
assert.deepEqual(withPrintLook({ colorModel: 'print', contrast: 3 }, 'color'), { colorModel: 'print', contrast: 3, toneProfile: 'print' });
{
  const preset = { toneProfile: 'filmic', saturation: 130, shadows: -20, glow: 10, contrast: 6 };
  assert.deepEqual(presetOnPrint(preset), { toneProfile: 'print', saturation: 112, shadows: -7, glow: 4, contrast: 6 });
  assert.equal(preset.toneProfile, 'filmic', 'the preset itself is left alone');
}
assert.ok(DEEP_CHROMA > 0 && DEEP_CHROMA < 1 && STOP_DENSITY > 0);

// ---- the record in a recipe ----
{
  const [red] = measure(frame());
  const { at, ...kept } = red.print;
  assert.ok(Number.isFinite(at));
  assert.deepEqual(checkedPrint(JSON.parse(JSON.stringify(red.print))), kept, 'where the base lies in the scan is not kept');
  for (const broken of [null, {}, { ...red.print, luma: [1, 2] }, { ...red.print, cast: ['x', 0, 0, 0] }, { ...red.print, film: null }]) assert.equal(checkedPrint(broken), null);
  assert.equal(checkedPrint({ ...red.print, luma: [1e9, 0, 0, 0] }).luma[0], 24);
}

// ---- a roll ----
{
  const film = [0.35, 0, -0.45];
  const frames = [0, 0.4, -0.5, 0.2, -0.2, 0.6].map((exposure, i) => measure(frame({ exposure, cast: film.map((v, c) => v + [0.25, 0, -0.25][c] * (i % 2 ? 1 : -1)) })));
  const before = JSON.stringify(frames);
  const roll = rollPrintData(frames);
  assert.equal(JSON.stringify(frames), before, 'the frames keep their own measurements');
  const blueOf = channels => channels[2].print.cast[2] - channels[1].print.cast[2];
  const range = list => spreadOf(list.map(blueOf));
  assert.ok(range(roll) < range(frames), 'frames of one roll come closer');
  roll.forEach((channels, i) => {
    assert.deepEqual(channels[0].print.luma, frames[i][0].print.luma, 'and keep their own exposure');
    assert.deepEqual(channels[0].print.rollLuma, roll[0][0].print.rollLuma);
    assert.ok(checkedPrint(channels[0].print).rollLuma);
  });
  assert.equal(rollPrintData([]), null);
  assert.equal(rollPrintData([frames[0], [{}, {}, {}]]), null, 'another model has no print to share');
}
console.log('print model: layers, paper, gray point, looks, recipe and roll passed');
