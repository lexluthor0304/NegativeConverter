// A picture cut from a scan of a negative, developed: from the film's
// densities to a positive (docs/scan-cells.md, "Developing"). The roll's
// layers are brought onto green by the roll's own curves, the colours are
// spread in density, and each picture gets its own exposure and black.
// Pure functions on planes; the numbers are those the roll this was built
// on (Vision3 500T, three years expired, a 2 x 4 grid per frame) was
// printed with.
import { bareLightLevelAt } from './bareLightField.js';

// Positive contrast: scene light is 10^(density / GAMMA).
const GAMMA = 0.45;
// Colour spread about the mean density, and where it fades: on the fog of
// the base (under FADE_DENSITY) the layers' difference is noise.
const SATURATION = 1.8;
const FADE_DENSITY = 0.15;
// The shoulder's white, in scene light (mid grey 0.18).
const WHITE = 8;
// How much of a picture's thinnest tone is taken out as black: BLACK of it,
// up to BLACK_BASE where the picture reaches the film's base (a true black).
const BLACK = 0.6;
const BLACK_BASE = 0.92;
// The least transmission read as film: 1.8 D over the base.
const DENSEST = 1.8;
// The roll's curves read each picture this far inside its lines, and no
// scan that shows bare light over more than LEAK_SHARE of its pictures.
const CURVE_INSET = 0.1;
const LEAK_SHARE = 0.05;
// Densities over the base that are no film's: bare light, the holder.
const BARE_DENSITY = -0.08;
const HOLDER_DENSITY = 1.7;
// The picture's tones are read this far inside its borders.
const TONE_INSET = 0.03;
// A picture with nothing denser than this has no highlights to place.
const FLAT_DENSITY = 0.25;
// The roll's curves: percentiles of its densities, smoothed.
const PERCENTILES = [0.3, ...Array.from({ length: 99 }, (_, i) => i + 1), 99.7];
const CURVE_SMOOTHING = 2;
// Pictures a roll needs before its layers are matched to each other.
// A picture's exposure is read off its box between the lines, this share of
// the film's width and height inside them: an overlap of two pictures and a
// frame line stay out, and the area does not move with the picture's content
// (a median between a bright sky and dark ground falls on either side with
// a few rows more or less).
export const TONE_AREA_INSET = 0.02;
export const CURVE_PICTURES = 16;

const fromSrgb = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const toSrgb = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
let decodeTable = null;
const decoded = () => (decodeTable ||= Float32Array.from({ length: 65536 }, (_, v) => fromSrgb(v / 65535)));
const tone = s => s * (1 + s / (WHITE * WHITE)) / (1 + s);
// The positive's sRGB sample of scene light, by a table over its square root.
let printTable = null;
const PRINT_TOP = 16;
function printed(s) {
  if (!printTable) {
    const top = tone(WHITE);
    printTable = Uint16Array.from({ length: 65536 }, (_, i) => {
      const light = (i / 65535) ** 2 * PRINT_TOP;
      return Math.round(toSrgb(Math.min(1, tone(light) / top)) * 65535);
    });
  }
  return printTable[s <= 0 ? 0 : s >= PRINT_TOP ? 65535 : Math.round(Math.sqrt(s / PRINT_TOP) * 65535)];
}

function percentile(sorted, p) {
  const at = (sorted.length - 1) * p / 100; const i = Math.floor(at); const t = at - i;
  return sorted[i] + (sorted[Math.min(sorted.length - 1, i + 1)] - sorted[i]) * t;
}

/**
 * What a reduced scan (scanCells.js: scanPlane) shows of its film: the
 * stray light on the holder, the film's base and the densities of its
 * pictures. `layout`: the scan's entry of findScanCells. Returns
 * { flare: [r, g, b] (linear), base: [r, g, b] (linear, flare and field
 * taken out) | null, leaked, densities: Float32Array of r, g, b triples
 * (none of a leaked scan) }.
 */
export function scanDensities(plane, layout) {
  const { width: w, height: h, rgb, step } = plane;
  const linear = (x, y, c) => (rgb[(y * w + x) * 3 + c] / 65535) ** 2;
  const median = values => (values.length ? Float32Array.from(values).sort()[values.length >> 1] : 0);
  // The holder beside the film, over the middle of the height.
  const flare = [0, 1, 2].map((c) => {
    const values = [];
    const x0 = Math.floor(layout.film.left / step) - 6; const x1 = Math.ceil(layout.film.right / step) + 6;
    for (let y = Math.floor(h * 0.3); y < h * 0.7; y += 2) {
      for (let x = 2; x < x0 - 2; x += 2) values.push(linear(x, y, c));
      for (let x = x1 + 2; x < w - 2; x += 2) values.push(linear(x, y, c));
    }
    return values.length >= 50 ? median(values) : 0;
  });
  const gainAt = (x, y) => (layout.field && layout.grid
    ? Math.exp(-bareLightLevelAt(layout.field, (x + 0.5) / w, (y + 0.5) / h, layout.grid.width, layout.grid.height)) : 1);
  // The mean of a 5 x 5 box: the layers' noise is not their density.
  const value = (x, y, c) => {
    let sum = 0; let n = 0;
    for (let j = Math.max(0, y - 2); j <= Math.min(h - 1, y + 2); j++) for (let i = Math.max(0, x - 2); i <= Math.min(w - 1, x + 2); i++) { sum += linear(i, j, c); n++; }
    return (sum / n - flare[c]) * gainAt(x, y);
  };
  const box = rect => ({ x0: Math.ceil(rect.left / step), x1: Math.floor((rect.left + rect.width) / step) - 1, y0: Math.ceil(rect.top / step), y1: Math.floor((rect.top + rect.height) / step) - 1 });
  const strips = [[], [], []];
  for (const rect of layout.rebates) {
    const b = box(rect);
    for (let y = b.y0; y <= b.y1; y += 2) for (let x = b.x0; x <= b.x1; x += 3) for (let c = 0; c < 3; c++) strips[c].push((linear(x, y, c) - flare[c]) * gainAt(x, y));
  }
  const base = strips[0].length >= 100 ? strips.map(median) : null;
  const densities = []; let seen = 0; let bare = 0;
  if (base && base.every(v => v > 0)) {
    for (const cell of layout.cells) {
      const b = box(cell);
      const dx = Math.round((b.x1 - b.x0) * CURVE_INSET); const dy = Math.round((b.y1 - b.y0) * CURVE_INSET);
      for (let y = b.y0 + dy; y <= b.y1 - dy; y += 3) {
        for (let x = b.x0 + dx; x <= b.x1 - dx; x += 3) {
          const d = [0, 1, 2].map(c => -Math.log10(Math.max(value(x, y, c), 1e-7) / base[c]));
          // Film only: not the bare light of a leak or the roll's end, not the holder.
          seen++;
          if (Math.min(...d) < BARE_DENSITY) { bare++; continue; }
          if (Math.max(...d) > HOLDER_DENSITY) continue;
          densities.push(d[0], d[1], d[2]);
        }
      }
    }
  }
  // A scan with a light leak, or the roll's end, says nothing of the layers.
  const leaked = seen > 0 && bare / seen > LEAK_SHARE;
  return { flare, base, leaked, densities: Float32Array.from(leaked ? [] : densities) };
}

/**
 * The roll's curves from the densities of its pictures (triples, as
 * scanDensities gives them, of every scan): red and blue density onto
 * green, percentile by percentile. { id, r: { x, y }, b: { x, y } }, or
 * null when there is too little to go by.
 */
export function buildCellCurves(densityLists) {
  const total = densityLists.reduce((sum, list) => sum + list.length / 3, 0);
  if (total < 5000) return null;
  const channels = [0, 1, 2].map((c) => {
    const values = new Float32Array(total); let at = 0;
    for (const list of densityLists) for (let i = c; i < list.length; i += 3) values[at++] = list[i];
    values.sort();
    const q = PERCENTILES.map(p => percentile(values, p));
    // Smoothed along the percentiles; the three at each end stay.
    const radius = Math.ceil(CURVE_SMOOTHING * 4);
    const kernel = Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * CURVE_SMOOTHING ** 2)));
    const norm = kernel.reduce((a, b) => a + b, 0);
    return q.map((v, i) => {
      if (i < 3 || i >= q.length - 3) return v;
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += kernel[k + radius] * q[Math.min(q.length - 1, Math.max(0, i + k))];
      return sum / norm;
    });
  });
  const pair = (c) => {
    const x = channels[c].slice(); const y = channels[1].slice();
    for (let i = 1; i < x.length; i++) { x[i] = Math.max(x[i], x[i - 1] + 1e-4); y[i] = Math.max(y[i], y[i - 1] + 1e-4); }
    return { x: x.map(v => Number(v.toFixed(4))), y: y.map(v => Number(v.toFixed(4))) };
  };
  const curves = { r: pair(0), b: pair(2) };
  let hash = 2166136261;
  for (const v of [...curves.r.x, ...curves.r.y, ...curves.b.x, ...curves.b.y]) hash = Math.imul(hash ^ Math.round(v * 10000), 16777619) >>> 0;
  return { id: 'cc1-' + hash.toString(36), ...curves };
}

/** Curves a project hands back, checked: the same shape or null. */
export function cellCurvesRecord(value) {
  const ok = side => side && Array.isArray(side.x) && Array.isArray(side.y) && side.x.length === PERCENTILES.length
    && side.y.length === PERCENTILES.length && [...side.x, ...side.y].every(Number.isFinite);
  if (!value || typeof value.id !== 'string' || !ok(value.r) || !ok(value.b)) return null;
  return { id: value.id.slice(0, 40), r: { x: value.r.x.map(Number), y: value.r.y.map(Number) }, b: { x: value.b.x.map(Number), y: value.b.y.map(Number) } };
}

// Gaussian widths (pixels) of the blur each layer's light gets.
const BLUR = { r: 0.8, g: 0.6, b: 1.4 };
// In place, separable, edges repeated.
function blur(plane, width, height, sigma) {
  const radius = Math.ceil(sigma * 3);
  const kernel = Float32Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)));
  const norm = kernel.reduce((a, b) => a + b, 0);
  for (let i = 0; i < kernel.length; i++) kernel[i] /= norm;
  const line = new Float32Array(Math.max(width, height) + 2 * radius);
  const pass = (length, stride, start) => {
    for (let i = 0; i < length; i++) line[i + radius] = plane[start + i * stride];
    for (let i = 0; i < radius; i++) { line[i] = line[radius]; line[length + radius + i] = line[length + radius - 1]; }
    for (let i = 0; i < length; i++) {
      let sum = 0;
      for (let k = 0; k < kernel.length; k++) sum += kernel[k] * line[i + k];
      plane[start + i * stride] = sum;
    }
  };
  for (let y = 0; y < height; y++) pass(width, 1, y * width);
  for (let x = 0; x < width; x++) pass(height, width, x);
}

// Window radius (pixels) and the density variance under which structure
// counts as noise, for the two layers that follow green.
const QUIET = { r: { radius: 5, epsilon: 0.015 ** 2 }, b: { radius: 14, epsilon: 0.02 ** 2 } };

// Box mean of radius r, edges averaged over what exists.
function boxMean(source, width, height, r) {
  const temp = new Float32Array(source.length); const out = new Float32Array(source.length);
  for (let y = 0; y < height; y++) {
    const row = y * width; let sum = 0;
    for (let x = 0; x <= Math.min(r, width - 1); x++) sum += source[row + x];
    for (let x = 0; x < width; x++) {
      temp[row + x] = sum / (Math.min(width - 1, x + r) - Math.max(0, x - r) + 1);
      if (x + r + 1 < width) sum += source[row + x + r + 1];
      if (x - r >= 0) sum -= source[row + x - r];
    }
  }
  const sums = new Float64Array(width);
  for (let y = 0; y <= Math.min(r, height - 1); y++) for (let x = 0; x < width; x++) sums[x] += temp[y * width + x];
  for (let y = 0; y < height; y++) {
    const count = Math.min(height - 1, y + r) - Math.max(0, y - r) + 1; const row = y * width;
    for (let x = 0; x < width; x++) out[row + x] = sums[x] / count;
    if (y + r + 1 < height) { const add = (y + r + 1) * width; for (let x = 0; x < width; x++) sums[x] += temp[add + x]; }
    if (y - r >= 0) { const drop = (y - r) * width; for (let x = 0; x < width; x++) sums[x] -= temp[drop + x]; }
  }
  return out;
}

// The guided filter (He, Sun, Tang): `plane` smoothed, its edges taken from `guide`.
function guided(guide, plane, width, height, radius, epsilon) {
  const n = guide.length;
  const product = new Float32Array(n); const square = new Float32Array(n);
  for (let i = 0; i < n; i++) { product[i] = guide[i] * plane[i]; square[i] = guide[i] * guide[i]; }
  const meanGuide = boxMean(guide, width, height, radius); const meanPlane = boxMean(plane, width, height, radius);
  const meanProduct = boxMean(product, width, height, radius); const meanSquare = boxMean(square, width, height, radius);
  const a = product; const b = square;
  for (let i = 0; i < n; i++) {
    a[i] = (meanProduct[i] - meanGuide[i] * meanPlane[i]) / (meanSquare[i] - meanGuide[i] * meanGuide[i] + epsilon);
    b[i] = meanPlane[i] - a[i] * meanGuide[i];
  }
  const meanA = boxMean(a, width, height, radius); const meanB = boxMean(b, width, height, radius);
  const out = meanPlane;
  for (let i = 0; i < n; i++) out[i] = meanA[i] * guide[i] + meanB[i];
  return out;
}

// A curve as a table over density.
const TABLE_FROM = -0.5; const TABLE_STEPS = 5000; const TABLE_SIZE = 12501;
function curveTable(curve) {
  return Float32Array.from({ length: TABLE_SIZE }, (_, i) => onGreen(TABLE_FROM + i / TABLE_STEPS, curve));
}

// A layer's density on green's scale; past the ends the curve goes on with
// its slope there, held between a half and two.
function onGreen(density, { x, y }) {
  const n = x.length;
  const clampSlope = v => Math.min(2, Math.max(0.5, v));
  if (density < x[0]) return y[0] + (density - x[0]) * clampSlope((y[3] - y[0]) / (x[3] - x[0]));
  if (density > x[n - 1]) return y[n - 1] + (density - x[n - 1]) * clampSlope((y[n - 1] - y[n - 6]) / (x[n - 1] - x[n - 6]));
  let lo = 0; let hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (x[mid] <= density) lo = mid; else hi = mid; }
  return y[lo] + (y[hi] - y[lo]) * (density - x[lo]) / (x[hi] - x[lo]);
}

// A picture's own exposure from its green densities: its middle density
// prints as mid grey, held between 1.2 and 3.3 stops under its highlights;
// `low` is its thinnest tone, where the black is taken.
function toneOf(greens) {
  const sorted = Float32Array.from(greens).sort();
  const high = percentile(sorted, 99.7); let low = percentile(sorted, 0.3); let middle;
  if (high < FLAT_DENSITY) { middle = FLAT_DENSITY; low = Math.min(low, 0); } else {
    const stop = GAMMA * Math.log10(2);
    middle = Math.max(percentile(sorted, 50), high - 3.3 * stop);
    middle = Math.max(Math.min(middle, high - 1.2 * stop), 0.22);
  }
  return { middle, low };
}

/**
 * A picture's exposure, read off `plane` (as developCell takes it) `inset`
 * of its width and height inside its edges: { middle, low } in green
 * density.
 */
export function cellTone(plane, base, inset = TONE_INSET) {
  const { width, height, data } = plane;
  const linear = decoded(); const count = width * height;
  const light = new Float32Array(count);
  for (let i = 0, o = 1; i < count; i++, o += 4) light[i] = linear[data[o]];
  blur(light, width, height, BLUR.g);
  const baseLight = Math.max(linear[base.g16], 1e-7); const floor = 10 ** -DENSEST;
  const greens = [];
  const dx = Math.round(width * inset); const dy = Math.round(height * inset);
  for (let y = dy; y < height - dy; y += 4) for (let x = dx; x < width - dx; x += 4) greens.push(-Math.log10(Math.max(light[y * width + x] / baseLight, floor)));
  return toneOf(greens);
}

/**
 * The positive of a cut picture. `plane`: RGBA16 in sRGB encoding, the
 * scan's light and flare taken out (cutScanCell); `base`: the film's base
 * in the same encoding ({ r16, g16, b16 }, rebateBase); `curves`: the
 * roll's (buildCellCurves) or null; `monochrome`: black-and-white film.
 * Returns a new RGBA16 plane, sRGB.
 */
export function developCell(plane, base, { curves = null, monochrome = false, tone = null } = {}) {
  const { width, height, data } = plane;
  const linear = decoded();
  const floor = 10 ** -DENSEST;
  // Each layer's density on green's scale, per pixel. The light is blurred
  // a little before its logarithm is taken: a starved layer's noise would
  // otherwise read as density (the mean of a log is under the log of a mean).
  const count = width * height;
  const planes = [[base.r16, curves?.r, BLUR.r, 0], [base.g16, null, BLUR.g, 1], [base.b16, curves?.b, BLUR.b, 2]].map(([b16, curve, sigma, c]) => {
    if (monochrome && c !== 1) return null;
    const light = new Float32Array(count);
    for (let i = 0, o = c; i < count; i++, o += 4) light[i] = linear[data[o]];
    blur(light, width, height, sigma);
    const baseLight = Math.max(linear[b16], 1e-7);
    const table = curve && !monochrome ? curveTable(curve) : null;
    for (let i = 0; i < count; i++) {
      const density = -Math.log10(Math.max(light[i] / baseLight, floor));
      light[i] = table ? table[Math.min(TABLE_SIZE - 1, Math.max(0, Math.round((density - TABLE_FROM) * TABLE_STEPS)))] : density;
    }
    return light;
  });
  if (monochrome) { planes[0] = planes[1]; planes[2] = planes[1]; } else {
    // The starved layers follow green where they share its structure (a
    // guided filter on the densities): what they show of their own at the
    // size of a few pixels is the sensor's noise, coloured speckle in print.
    planes[2] = guided(planes[1], planes[2], width, height, QUIET.b.radius, QUIET.b.epsilon);
    planes[0] = guided(planes[1], planes[0], width, height, QUIET.r.radius, QUIET.r.epsilon);
  }
  // Read inside the borders: where two pictures overlap at a line the film
  // was exposed twice, and that band is no highlight of this picture.
  let middle; let low;
  if (tone) ({ middle, low } = tone); else {
    const greens = [];
    const dx = Math.round(width * TONE_INSET); const dy = Math.round(height * TONE_INSET);
    for (let y = dy; y < height - dy; y += 4) for (let x = dx; x < width - dx; x += 4) greens.push(planes[1][y * width + x]);
    ({ middle, low } = toneOf(greens));
  }
  const share = BLACK + (BLACK_BASE - BLACK) * Math.min(1, Math.max(0, (0.12 - low) / 0.1));
  const black = share * 0.18 * 10 ** ((low - middle) / GAMMA);
  const lift = 1 / (1 - black / 0.18 * 0.5);
  const scale = Math.LN10 / GAMMA;
  const out = new Uint16Array(data.length);
  for (let i = 0, o = 0; i < count; i++, o += 4) {
    let r = planes[0][i]; const g = planes[1][i]; let b = planes[2][i];
    const mean = (r + g + b) / 3;
    const spread = SATURATION * (0.25 + 0.75 * Math.min(1, Math.max(0, mean / FADE_DENSITY)));
    r = mean + (r - mean) * spread; const g2 = mean + (g - mean) * spread; b = mean + (b - mean) * spread;
    out[o] = printed((0.18 * Math.exp((r - middle) * scale) - black) * lift);
    out[o + 1] = printed((0.18 * Math.exp((g2 - middle) * scale) - black) * lift);
    out[o + 2] = printed((0.18 * Math.exp((b - middle) * scale) - black) * lift);
    out[o + 3] = 65535;
  }
  return { width, height, data: out };
}

/** A base in linear light as cut planes hold it: { r16, g16, b16 }, sRGB. */
export function encodedBase([r, g, b]) {
  const encode = v => Math.round(toSrgb(Math.min(1, Math.max(0, v))) * 65535);
  return { r16: encode(r), g16: encode(g), b16: encode(b) };
}
