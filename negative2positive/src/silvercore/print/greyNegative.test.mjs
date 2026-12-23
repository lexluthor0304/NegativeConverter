// Standalone Node test: node negative2positive/src/silvercore/print/greyNegative.test.mjs
// The print of a black and white negative (docs/print-model.md): the scale of the film, the
// tones read from a scan whose greys are known, the paper, and the same reading on every path.
import assert from 'node:assert/strict';
import { BARE_FILM, GREY_STOP, greyKnots, greyStops, measureTones } from './greyNegative.js';
import { PRINT_GREYS, accumulateBalanceGrid, accumulateGreyGrid, createBalanceGrid, mergeBalanceGrid } from './printBalance.js';
import { checkedPrint, printChannelData } from './printAnalysis.js';
import { EXPOSURE_UNIT, printKnots, tonedZones } from './printCurve.js';
import { rollPrintData } from './printRoll.js';
import { withPrintLook } from './printLooks.js';
import { readGreySource } from '../engine/ImageProcessor.js';
import { resolveSilverCoreParams } from '../../pipeline/silverAdapter.js';

const encode = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const code = light => Math.max(0, Math.min(65535, Math.round(encode(light) * 65535)));
const near = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} for ${expected}`);

// ---- the film's scale ----
{
  const base = 0.62, { levels, codes } = greyKnots(base);
  assert.equal(levels.length, codes.length);
  assert.ok(codes.every((value, k) => !k || value < codes[k - 1]) && levels.every((value, k) => !k || value > levels[k - 1]));
  assert.equal(codes[0], 65535, 'from the brightest a scan can be');
  const at = codes.findIndex(value => value <= code(base));
  near(levels[at], BARE_FILM, 0.1, 'the base is where bare film lies');
  near(greyStops(code(base * 10 ** (-2 * GREY_STOP)), code(base)), BARE_FILM + 2, 0.01, 'density over the base, in stops of the film');
}

// ---- a negative ----
// A scene of patches from shadow to highlight on a film of its own: `gamma`, density per stop
// of light, over a base of `base` light. `greys`: where its four greys then lie.
const SCENE = Array.from({ length: 13 }, (_, i) => -3.6 + 5.6 * i / 12);
function negative({ gamma = 0.17, exposure = 0, base = 0.7, width = 96, height = 72 } = {}) {
  const data = new Uint16Array(width * height * 4);
  let seed = 5;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0xffffffff; };
  const density = stops => Math.max(0, gamma * (stops + exposure + 5));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const stops = SCENE[((x >> 3) * 5 + (y >> 3) * 3) % SCENE.length] + (random() - 0.5) * 0.3;
    data.fill(code(base * 10 ** -density(stops)), (y * width + x) * 4, (y * width + x) * 4 + 3);
    data[(y * width + x) * 4 + 3] = 65535;
  }
  return { image: { width, height, data }, base: code(base), greys: PRINT_GREYS.map(grey => density(grey) / GREY_STOP + BARE_FILM) };
}
const whole = ({ width, height }) => ({ left: 0, top: 0, width, height });
const gridOf = image => accumulateBalanceGrid(createBalanceGrid(whole(image)), image);
for (const film of [{}, { gamma: 0.13 }, { gamma: 0.23 }, { exposure: 1.5 }, { exposure: -1 }, { base: 0.35 }]) {
  const { image, base, greys } = negative(film);
  for (const known of [base, null]) {
    const tones = measureTones(gridOf(image), known);
    assert.equal(tones.bare, known !== null);
    // Unknown, the clearest part of the picture stands in for the base: every stop shifts with it.
    const shift = known ? 0 : Math.log10(tones.base / 0.7 * (0.7 / (film.base ?? 0.7))) / GREY_STOP;
    greys.forEach((grey, k) => near(tones.greys[k], grey + shift, k === 1 || k === 2 ? 0.55 : 1.1, `${JSON.stringify(film)} base ${known} grey ${PRINT_GREYS[k]}`));
  }
}
assert.equal(measureTones(gridOf(negative({ width: 7, height: 7 }).image), null), null, 'too small a picture says nothing');
assert.equal(measureTones(gridOf(negative().image), code(0.1)).bare, false, 'film much brighter than the "base" says that it was none');

// ---- the print ----
const params = { colorModel: 'print', imageType: 'negative', printGrey: true };
const printAt = (channels, settings, value) => {
  const { x, y } = printKnots(channels, settings), k = x[0].findIndex(knot => knot <= value);
  return y.map(curve => curve[k]);
};
{
  const { image, base } = negative({ exposure: 0.5 });
  const channels = printChannelData(gridOf(image), { ...params, printBase: base });
  assert.equal(channels.length, 3);
  assert.deepEqual(checkedPrint(JSON.parse(JSON.stringify(channels[0].print))), channels[0].print, 'a recipe keeps it');
  assert.ok(channels.every(channel => channel.whitePointOrigin < channel.blackPointOrigin && channel.print.grey > 0));
  const middle = code(0.7 * 10 ** -(0.17 * 5.5));
  const plain = printAt(channels, {}, middle);
  near(plain[0], 0.46, 0.1, 'an 18% grey prints as one');
  assert.ok(plain.every(value => value === plain[0]), 'without a colour');
  for (const settings of [{}, { temp: 60 }, { exposure: 40 }]) assert.ok(printAt(channels, settings, base).every(value => value < 0.02), 'bare film is the paper\'s black');
  // Its warmth is a tone, sepia to a cold blue, at the lightness it has; it has no filters.
  const luma = value => value.reduce((sum, v, c) => sum + [0.2126, 0.7152, 0.0722][c] * ((v + 0.055) / 1.055) ** 2.4, 0);
  for (const temp of [30, 100, -40]) {
    const [r, g, b] = printAt(channels, { temp }, middle), share = (r - g) / (r - b);
    assert.ok((r - b) * temp > 0 && share > 0.2 && share < 0.5, `warmth ${temp} is brown or blue, not green: ${[r, g, b]}`);
    near(luma([r, g, b]), luma(plain), 0.025, `and as light at ${temp}`);
  }
  assert.deepEqual(printAt(channels, { tint: 40, cyan: -30 }, middle), plain);
  const zones = tonedZones({ shadowTemp: 10, shadowTint: -8, midCyan: 6, contrast: 3 });
  assert.ok(zones.shadowCyan < 0 && zones.shadowTint > 0 && zones.midCyan === 0 && zones.contrast === 3, 'nor have its shadows and highlights');
  assert.ok(printAt(channels, { exposure: 1 / EXPOSURE_UNIT }, middle)[0] > plain[0] + 0.12, 'and a stop of light is one');
  assert.ok(printAt(channels, { contrast: 60 }, code(0.7 * 10 ** -(0.17 * 6.6)))[0] > printAt(channels, {}, code(0.7 * 10 ** -(0.17 * 6.6)))[0]);
}
{
  // Nothing to read: a middle exposure, never a crash.
  const channels = printChannelData(gridOf(negative({ width: 6, height: 6 }).image), { ...params, printBase: null });
  assert.ok(printKnots(channels, {}).y[0].every(Number.isFinite));
}

// ---- the same reading from a colour plane, a grey plane, the source and its bands ----
{
  const { image, base } = negative({ width: 211, height: 157 });
  const weights = { r: 0.299, g: 0.587, b: 0.114 }, bounds = { left: 13, top: 9, width: 180, height: 131 };
  for (let p = 0; p < 211 * 3; p++) image.data[p * 4 + 3] = 0; // outside a rotated picture
  const grey = Uint16Array.from({ length: 211 * 157 }, (_, p) => image.data[p * 4]);
  const expected = printChannelData(accumulateBalanceGrid(createBalanceGrid(bounds), image), { ...params, printBase: base });
  const settings = { ...params, printBase: base };
  assert.deepEqual(printChannelData(accumulateGreyGrid(createBalanceGrid(bounds), grey, 211, image.data), settings), expected, 'a grey plane');
  assert.deepEqual(printChannelData(readGreySource(image.data, 211, bounds, weights, null, settings).grid, settings), expected, 'the source');
  let merged = null;
  for (const [from, to] of [[0, 5], [5, 70], [70, 71], [71, 157]]) {
    merged = mergeBalanceGrid(merged, readGreySource(image.data.subarray(from * 211 * 4, to * 211 * 4), 211, bounds, weights, null, settings, from).grid);
  }
  assert.deepEqual(printChannelData(merged, settings), expected, 'its bands');
}

// ---- a roll, the parameters and the looks ----
{
  const frames = [0, 0.8, -0.6].map(exposure => { const { image, base } = negative({ exposure }); return printChannelData(gridOf(image), { ...params, printBase: base }); });
  const roll = rollPrintData(frames);
  roll.forEach((channels, i) => channels.forEach((channel, c) => {
    assert.deepEqual(channel.print.luma, frames[i][c].print.luma, 'every frame keeps its exposure');
    assert.ok(channel.print.cast.every(value => value === 0) && channel.print.grey === frames[i][c].print.grey, 'and has no colour');
    assert.equal(channel.print.rollLuma.length, PRINT_GREYS.length);
  }));

  const measured = { r: 200, g: 190, b: 180, method: 'rebate', bare: true };
  const settings = resolveSilverCoreParams('bw', { colorModel: 'print', filmBase: measured });
  assert.equal(settings.colorModel, 'print');
  assert.equal(settings.printGrey, true);
  near(settings.printBase, (200 * 0.299 + 190 * 0.587 + 180 * 0.114) * 257, 1, 'the base as the grey the scan is mixed to');
  assert.equal(resolveSilverCoreParams('bw', { colorModel: 'print', filmBase: { ...measured, method: 'auto', bare: false } }).printBase, null, 'a guess is none');
  assert.equal(resolveSilverCoreParams('bw', { colorModel: 'standard', filmBase: measured }).colorModel, 'mono', 'an earlier recipe keeps its conversion');
  assert.equal(resolveSilverCoreParams('positive', { colorModel: 'print', positiveMonochrome: true }).colorModel, 'mono');

  assert.ok(withPrintLook({ colorModel: 'print-warm' }, 'bw').temperature > withPrintLook({ colorModel: 'print-warm' }, 'color').temperature);
  assert.ok(withPrintLook({ colorModel: 'print-frontier' }, 'bw').contrast > 0 && withPrintLook({ colorModel: 'print-noritsu' }, 'bw').contrast < 0);
}

console.log('greyNegative.test: ok');
