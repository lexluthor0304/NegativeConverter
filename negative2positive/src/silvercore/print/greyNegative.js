// The black and white side of the print model.
//
// A black and white negative has one layer and no mask. Its scan, mixed to one grey, is
// read as density over the film base, and the question is only where the scene's four greys
// lie on it: how dense its shadows, its middle and its highlights came out, which exposure
// and development decide and the picture shows. A small network reads that from how the
// densities are distributed and how they lie across the picture. The print is made on the
// same paper as a colour print's (printCurve.js).
//
// Fitted on simulated scans of photographs (docs/print-model.md); greyNegativeModel.js holds
// nothing but its numbers.

import { GREY_NEGATIVE_MODEL } from './greyNegativeModel.js';

// Density per stop of scene light on the average film as it is usually developed, and how
// far over the base, in such stops, an 18% grey lies at the rated speed.
export const GREY_STOP = 0.18;
const GREY_MIDDLE = 4.2;

const decode = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const encode = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const lightOf = (code) => decode(Math.max(code, 0.5) / 65535);

/** Stops of the film for a scan's light over a base of `base` light. */
const stopsOver = (light, base) => Math.log10(base / light) / GREY_STOP - GREY_MIDDLE;
/** The same for two 16-bit codes. */
export const greyStops = (code, baseCode) => stopsOver(lightOf(code), lightOf(baseCode));

// Knots of the curve: from the brightest a scan can be to far denser than film gets.
const KNOTS = 300;
const DENSEST = 4;

/** `levels` in stops and the scan's `codes` for them (falling), over a base of `base` light. */
export function greyKnots(base) {
  const levels = [], codes = [];
  const first = Math.log10(base);
  for (let k = 0; k < KNOTS; k++) {
    const density = first + (DENSEST - first) * k / (KNOTS - 1);
    const code = Math.round(encode(base * Math.pow(10, -density)) * 65535);
    if (code === codes[codes.length - 1]) continue;
    codes.push(code);
    levels.push(density / GREY_STOP - GREY_MIDDLE);
  }
  return { levels, codes };
}

function quantile(sorted, fraction) {
  const at = fraction * (sorted.length - 1), low = Math.floor(at);
  return sorted[low] + (sorted[Math.min(sorted.length - 1, low + 1)] - sorted[low]) * (at - low);
}

const SHARES = [0.005, 0.02, 0.05, 0.1, 0.25, 0.4, 0.6, 0.75, 0.9, 0.95, 0.98, 0.995];
const ALONG = 6, ACROSS = 4; // parts of the picture along its longer and its shorter side
const DARKEST = 0.006;
const BRIGHTEST = 0.01;

/**
 * What a grid of stops (NaN: no picture) says: `middle`, its median; `values`, how the rest is
 * distributed around it, over the picture as a whole and over 6 x 4 parts of it; `film`, where
 * it lies over the base; the stops of its `black` and its `white`. Null for too small a picture.
 */
export function toneStatistics(stops, columns, rows) {
  const sorted = Float64Array.from(stops.filter((value) => value === value)).sort();
  const n = sorted.length;
  if (n < 64) return null;
  const middle = quantile(sorted, 0.5);
  const spread = SHARES.map((share) => quantile(sorted, share));
  const upright = rows > columns;
  const sums = new Float64Array(ALONG * ACROSS), counts = new Uint32Array(ALONG * ACROSS);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const value = stops[y * columns + x];
      if (value !== value) continue;
      const along = Math.floor((upright ? y / rows : x / columns) * ALONG), across = Math.floor((upright ? x / columns : y / rows) * ACROSS);
      sums[across * ALONG + along] += value;
      counts[across * ALONG + along]++;
    }
  }
  const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
  return {
    middle,
    values: [...spread.map((value) => value - middle), ...Array.from(sums, (sum, part) => (counts[part] ? sum / counts[part] - middle : 0))],
    film: [middle, spread[0], spread[1], spread[10], spread[11]],
    black: mean(sorted.subarray(0, Math.max(3, Math.round(DARKEST * n)))),
    white: mean(sorted.subarray(-Math.max(3, Math.round(BRIGHTEST * n)))),
  };
}

let network = null;

/** The stops of the scene's four greys (PRINT_GREYS); `bare`: the base was measured. */
export function estimateTones(statistics, bare) {
  const net = network ??= Object.fromEntries(Object.entries(GREY_NEGATIVE_MODEL).map(([key, values]) => [key, Float64Array.from(values, (value) => value / 1000)]));
  const inputs = [...statistics.values, ...(bare ? statistics.film : [])].map((value, i) => Math.max(-3.5, Math.min(3.5, (value - net.mean[i]) / net.scale[i])));
  while (inputs.length < net.mean.length) inputs.push(0);
  inputs.push(bare ? 1 : 0);
  const weigh = (table, row, from) => from.reduce((sum, x, i) => sum + x * table[row * from.length + i], 0);
  const units = Array.from(net.hiddenBias, (bias, h) => Math.tanh(bias + weigh(net.hidden, h, inputs)));
  return Array.from(net.bias, (bias, k) => statistics.middle + bias + weigh(net.out, k, units) + weigh(net.direct, k, inputs));
}

// Bare film is only what hardly anything in the picture outshines.
const BRIGHTER = 0.1;
const TOLERATED = 0.02;

// The light of every cell of a grid; NaN where it saw no picture.
function cellLight({ sums, counts }) {
  const full = counts.reduce((most, count) => Math.max(most, count), 0);
  return Float64Array.from(counts, (count, cell) => (count && count * 2 >= full ? lightOf(sums[cell * 3] / count) : NaN));
}

/** The light of the clearest cell of a grid. */
export const clearestLight = (grid) => cellLight(grid).reduce((most, value) => (value > most ? value : most), 0);

/**
 * The tones of a picture from its grid of scan codes (printBalance.js, one grey per cell).
 * `baseCode` is the grey of its film base, or null where none was measured: the clearest part
 * of the picture (or `clearest`, that of the pictures beside it) then stands in for it. `base`,
 * the base's light, and `bare`, whether that is bare film; `greys`, `black` and `white` in
 * stops. Null for too small a picture.
 */
export function measureTones(grid, baseCode, clearest = clearestLight(grid)) {
  const { columns, rows } = grid;
  const light = cellLight(grid);
  const seen = light.filter((value) => value === value);
  if (!seen.length) return null;
  const base = baseCode ? lightOf(baseCode) : clearest;
  const measured = Boolean(baseCode) && seen.filter((value) => value > base * 10 ** BRIGHTER).length <= seen.length * TOLERATED;
  const statistics = toneStatistics(light.map((value) => stopsOver(value, base)), columns, rows);
  return statistics && { base, bare: measured, greys: estimateTones(statistics, measured), black: statistics.black, white: statistics.white };
}

/** Where bare film lies on the scale of stops. */
export const BARE_FILM = -GREY_MIDDLE;
