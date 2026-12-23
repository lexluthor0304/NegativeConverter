// How a positive came in: how dark, and with which cast.
//
// Most positives are finished: a lab's scan, a picture that was printed before. They have to
// come out as they went in. A camera's scan of a slide can be stops too dark and tinted by its
// light. One picture cannot say for sure which it is: a grey facade under a warm light and a
// warm facade look the same. So a small network, fitted on photographs of both kinds, gives
// the exposure and the cast that are to be expected, which is next to nothing for a picture
// that may well be finished, and what stays below a threshold is left alone altogether.
//
// Fitted as docs/positive-processing.md describes; slideTonesModel.js holds nothing but numbers.

import { SLIDE_TONES_MODEL } from './slideTonesModel.js';

const PARTS = 8; // of the picture's lightness, dark to light
const CLIPPED = 251;
const PEAKS = [0.02, 0.1, 0.5, 0.9, 0.99, 0.997];
const LOG = Float64Array.from({ length: 256 }, (_, code) => Math.log(Math.max(1, code) / 255));

const quantile = (sorted, share) => {
  const at = share * (sorted.length - 1), low = Math.floor(at);
  return sorted[low] + (sorted[Math.min(sorted.length - 1, low + 1)] - sorted[low]) * (at - low);
};

/**
 * What the points of a picture say (`sample`: 8-bit R, G, B, A in turn): red and blue against
 * green, as logarithms of codes, in each eighth of its lightness and in the least coloured
 * quarter of that eighth; over the whole; in its lightest and its darkest; how light it is,
 * how coloured, and how much of it is clipped. Null for too few points.
 */
export function slideStatistics(sample) {
  const n = sample.length >> 2;
  if (n < 256) return null;
  // The lightness in front, the point's number behind it: a plain sort orders the points.
  const order = new Float64Array(n);
  for (let p = 0; p < n; p++) {
    const light = 0.3 * LOG[sample[p * 4]] + 0.59 * LOG[sample[p * 4 + 1]] + 0.11 * LOG[sample[p * 4 + 2]];
    order[p] = Math.round((light + 6) * 65536) * 1048576 + p;
  }
  order.sort();
  const values = [], total = [0, 0];
  let coloured = 0;
  for (let part = 0; part < PARTS; part++) {
    const from = Math.floor(n * part / PARTS), to = Math.floor(n * (part + 1) / PARTS), count = to - from;
    const red = new Float64Array(count), blue = new Float64Array(count), chroma = new Float64Array(count);
    let sumRed = 0, sumBlue = 0;
    for (let k = 0; k < count; k++) {
      const i = (order[from + k] % 1048576) * 4, green = LOG[sample[i + 1]];
      red[k] = LOG[sample[i]] - green;
      blue[k] = LOG[sample[i + 2]] - green;
      chroma[k] = Math.abs(red[k]) + Math.abs(blue[k]);
      sumRed += red[k];
      sumBlue += blue[k];
      coloured += chroma[k];
    }
    const limit = quantile(chroma.slice().sort(), 0.25);
    let greyRed = 0, greyBlue = 0, greys = 0;
    for (let k = 0; k < count; k++) {
      if (chroma[k] > limit) continue;
      greyRed += red[k];
      greyBlue += blue[k];
      greys++;
    }
    values.push(sumRed / count, sumBlue / count, greyRed / greys, greyBlue / greys);
    total[0] += sumRed;
    total[1] += sumBlue;
  }
  values.push(total[0] / n, total[1] / n);
  const channels = [0, 1, 2].map((c) => Uint8Array.from({ length: n }, (_, p) => sample[p * 4 + c]).sort());
  const power = channels.map((codes) => Math.log(codes.reduce((sum, code) => sum + (code / 255) ** 6, 0) / n + 1e-12) / 6);
  values.push(power[0] - power[1], power[2] - power[1]);
  const light = channels.map((codes) => Math.log(Math.max(1, quantile(codes, 0.99)) / 255));
  values.push(light[0] - light[1], light[2] - light[1]);
  const dark = channels.map((codes) => quantile(codes, 0.01) / 255);
  values.push(4 * (dark[0] - dark[1]), 4 * (dark[2] - dark[1]));
  let blown = 0, white = 0;
  const peaks = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    const r = sample[p * 4], g = sample[p * 4 + 1], b = sample[p * 4 + 2];
    peaks[p] = Math.max(r, g, b);
    if (peaks[p] > CLIPPED) blown++;
    if (Math.min(r, g, b) > CLIPPED) white++;
  }
  peaks.sort();
  for (const share of PEAKS) values.push(Math.log(Math.max(1, quantile(peaks, share)) / 255));
  values.push(coloured / n, blown / n, white / n);
  return values;
}

let network = null;

/** `stops` too dark, and `red` and `blue` against green, as logarithms of codes. */
export function estimateSlide(values) {
  const net = network ??= Object.fromEntries(Object.entries(SLIDE_TONES_MODEL).map(([key, table]) => [key, Float64Array.from(table, (value) => value / 1000)]));
  const inputs = values.map((value, i) => Math.max(-4, Math.min(4, (value - net.mean[i]) / net.scale[i])));
  const weigh = (table, row, from) => from.reduce((sum, x, i) => sum + x * table[row * from.length + i], 0);
  const units = Array.from(net.hiddenBias, (bias, h) => Math.tanh(bias + weigh(net.hidden, h, inputs)));
  // The network's three numbers are in units of `spread`, which is what each varies by.
  const [red, blue, stops] = Array.from(net.bias, (bias, k) => (bias + weigh(net.out, k, units)) * net.spread[k]);
  return { stops, red, blue };
}

const LEAST_STOPS = 0.12;
const LEAST_CAST = 0.012;
const MIDDLE = 0.4614; // the code of an 18% grey
const MOST_LIFT = 3;
const encode = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

/**
 * The correction of a positive from its points: `wb`, what each channel's code is multiplied
 * by (none above 1), and `gain`, the lift of PositiveProcessing.js that raises an 18% grey by
 * the missing stops while black and white stay. Both are 1 for a picture that looks finished.
 */
export function readSlide(sample, { monochrome = false } = {}) {
  const values = slideStatistics(sample);
  if (!values) return { gain: 1, wb: [1, 1, 1] };
  const { stops, red, blue } = estimateSlide(values);
  const missing = Math.max(0, stops - LEAST_STOPS);
  const grey = encode(Math.min(0.97, 0.18 * 2 ** missing));
  const gain = missing ? Math.min(MOST_LIFT, grey * (1 - MIDDLE) / (MIDDLE * (1 - grey))) : 1;
  const cast = Math.hypot(red, blue), share = monochrome ? 0 : Math.max(0, 1 - LEAST_CAST / cast);
  const wb = share ? [Math.exp(-red * share), 1, Math.exp(-blue * share)] : [1, 1, 1];
  const most = Math.max(...wb);
  return { gain, wb: wb.map((value) => value / most) };
}
