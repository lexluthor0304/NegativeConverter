// The roll's layer balance: what an aged colour negative's three dye layers
// no longer agree on, measured on the whole roll and corrected on the
// negative, before the conversion (docs/expired-film-rescue.md, "The layers
// of a roll").
//
// A colour negative's layers age at different rates: one loses speed (its
// toe starts later), another loses contrast (its curve is flatter). The cast
// that results is a function of each layer's own density, so it cannot be
// one gain per channel, and it is the same on every frame of the roll. The
// frames of a roll together show every density in every layer; where a
// frame is a sky or a lawn the others are not. So the pixels of all frames
// are pooled, and for each density of the green layer the red (and the
// blue) density the roll's pixels have there is read as their median: half
// of what the roll shows at that density is redder, half is less red, and
// a neutral sits in the middle. That is the layer's curve against green;
// its inverse maps the layer back onto green. Two monotone curves.
//
// (Matching the layers' histograms quantile by quantile reads the same from
// less memory, but a scene's red and blue vary more than its green, and the
// wider histogram then bends the curve of a healthy roll.)
//
// Densities are read on the plane the conversion works on (film-base gains
// applied, in the source's transfer encoding): -log10(value / 65535). The
// curves only need each channel to be monotone, so the encoding does not
// have to be linear, but the frames of one measurement must share it.
//
// Pure module: no DOM, no OpenCV.

export const LAYER_CURVE_VERSION = 1;
// A frame's pixels as two tables, green density by red and green by blue:
// LAYER_GREEN_BINS × LAYER_BINS cells over 0 .. LAYER_DENSITY_MAX each way.
export const LAYER_BINS = 256;
export const LAYER_GREEN_BINS = 128;
export const LAYER_DENSITY_MAX = 2.56;
// Nodes of a stored curve.
export const LAYER_NODES = 33;
// A roll shows every density in every layer only with enough frames.
export const LAYER_MIN_FRAMES = 6;
// What a straight line (a gain and a gamma, which the conversion's own
// per-channel levels already answer) leaves of a curve; below this the
// layers of the roll still agree and nothing is corrected.
export const LAYER_MIN_DEPARTURE = 0.02;
// A departure no aged film has: what was measured is not the film (a holder,
// bare light, a frame that is no negative), and there are no curves.
export const LAYER_MAX_DEPARTURE = 0.3;
// How far above the film base (in density) a value still is film. Brighter
// is bare light: a perforation, the gap beside a strip.
export const LAYER_BASE_MARGIN = 0.05;
// The ends of a curve continue with the slope of its last nodes, held within
// these, so a density no frame of the roll showed is not thrown far.
const SLOPE_MIN = 0.5;
const SLOPE_MAX = 2;
// A curve never moves a density further than this.
const SHIFT_MAX = 0.6;

const PIXEL_MAX_16 = 65535;
// Below this a value is clipped black and has no density to read.
const VALUE_FLOOR = Math.ceil(PIXEL_MAX_16 * Math.pow(10, -2.4));
const BIN_SCALE = LAYER_BINS / LAYER_DENSITY_MAX;
const GREEN_SCALE = LAYER_GREEN_BINS / LAYER_DENSITY_MAX;
// The share of the roll a green density needs before its median counts, and
// the share of the roll left out at each end.
const MIN_BIN_SHARE = 0.0015;
const END_SHARE = 0.003;

let binOfValue = null;
let greenBinOfValue = null;
function binTables() {
  if (binOfValue) return;
  binOfValue = new Uint16Array(65536);
  greenBinOfValue = new Uint16Array(65536);
  for (let v = 0; v <= PIXEL_MAX_16; v++) {
    const density = -Math.log10(Math.max(v, 1) / PIXEL_MAX_16);
    binOfValue[v] = Math.min(LAYER_BINS - 1, Math.floor(density * BIN_SCALE));
    greenBinOfValue[v] = Math.min(LAYER_GREEN_BINS - 1, Math.floor(density * GREEN_SCALE)) * LAYER_BINS;
  }
}

/** Empty density tables of one frame. */
export function createLayerHistograms() {
  return { rg: new Uint32Array(LAYER_GREEN_BINS * LAYER_BINS), bg: new Uint32Array(LAYER_GREEN_BINS * LAYER_BINS), total: 0 };
}

/**
 * Adds the pixels of a 16-bit RGBA plane inside `bounds` ({ left, top,
 * width, height }) to `histograms`. Transparent pixels (outside a rotated
 * sample) are skipped when `skipTransparent` is set.
 */
export function accumulateLayerHistograms(image16, bounds, histograms, { skipTransparent = false, ceiling = null } = {}) {
  // `ceiling`: per channel, the highest value that is still film (the base
  // and its margin); a pixel above it in any channel is left out, and so is
  // one without a value in green.
  const maxR = ceiling ? ceiling[0] : PIXEL_MAX_16; const maxG = ceiling ? ceiling[1] : PIXEL_MAX_16; const maxB = ceiling ? ceiling[2] : PIXEL_MAX_16;
  const { data, width } = image16;
  binTables();
  const bins = binOfValue; const greenBins = greenBinOfValue;
  const left = Math.max(0, bounds.left | 0);
  const top = Math.max(0, bounds.top | 0);
  const right = Math.min(width, left + (bounds.width | 0));
  const bottom = Math.min(image16.height, top + (bounds.height | 0));
  const { rg, bg } = histograms;
  let total = 0;
  for (let y = top; y < bottom; y++) {
    let i = (y * width + left) * 4;
    const end = (y * width + right) * 4;
    for (; i < end; i += 4) {
      if (skipTransparent && data[i + 3] === 0) continue;
      const red = data[i]; const green = data[i + 1]; const blue = data[i + 2];
      if (red > maxR || green > maxG || blue > maxB || green < VALUE_FLOOR) continue;
      const row = greenBins[green];
      rg[row + bins[red]]++;
      bg[row + bins[blue]]++;
      total++;
    }
  }
  histograms.total += total;
  return histograms;
}

// The median density of one green row of a pooled table, and the row's weight.
function rowMedian(table, row) {
  const offset = row * LAYER_BINS;
  let weight = 0;
  for (let i = 0; i < LAYER_BINS; i++) weight += table[offset + i];
  if (!(weight > 0)) return { weight: 0, median: 0 };
  let running = 0;
  for (let i = 0; i < LAYER_BINS; i++) {
    const cell = table[offset + i];
    if (running + cell >= weight / 2) {
      const fraction = cell > 0 ? (weight / 2 - running) / cell : 0.5;
      return { weight, median: (i + fraction) / BIN_SCALE };
    }
    running += cell;
  }
  return { weight, median: LAYER_DENSITY_MAX };
}

function smoothed(values, sigma) {
  const radius = Math.ceil(sigma * 3);
  const kernel = [];
  for (let k = -radius; k <= radius; k++) kernel.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
  const n = values.length;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0; let weight = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = Math.min(n - 1, Math.max(0, i + k));
      sum += values[j] * kernel[k + radius];
      weight += kernel[k + radius];
    }
    out[i] = sum / weight;
  }
  // The two ends are quantiles of their own: a mean over neighbours that
  // exist only on one side would pull them inwards.
  out[0] = values[0]; out[n - 1] = values[n - 1];
  return out;
}

function increasing(values) {
  const out = values.slice();
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1] + 1e-5);
  return out;
}

function interpolate(xs, ys, x) {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0; let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid; else hi = mid;
  }
  const span = xs[hi] - xs[lo];
  return span > 0 ? ys[lo] + (ys[hi] - ys[lo]) * (x - xs[lo]) / span : ys[lo];
}

// What a least-squares line leaves of y over x: the largest distance.
function departureFromLine(xs, ys) {
  const n = xs.length;
  let sx = 0; let sy = 0; let sxx = 0; let sxy = 0;
  for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i]; }
  const denominator = n * sxx - sx * sx;
  const slope = denominator > 0 ? (n * sxy - sx * sy) / denominator : 1;
  const offset = (sy - slope * sx) / n;
  let worst = 0;
  for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(ys[i] - (slope * xs[i] + offset)));
  return worst;
}

function round4(value) { return Math.round(value * 10000) / 10000; }

// FNV-1a over the curve's numbers: the identity the conversion caches key on.
function curveId(parts) {
  let hash = 0x811c9dc5;
  const text = parts.join(',');
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `lc${LAYER_CURVE_VERSION}-${hash.toString(36)}`;
}

// The layer's curve onto green from the pooled table: per green density
// the layer's median density, smoothed and made to rise, then read the other
// way round at LAYER_NODES densities of the layer.
function curveFromTable(table) {
  let all = 0;
  const rows = [];
  for (let row = 0; row < LAYER_GREEN_BINS; row++) {
    const { weight, median } = rowMedian(table, row);
    rows.push({ green: (row + 0.5) / GREEN_SCALE, weight, median });
    all += weight;
  }
  if (!(all > 0)) return null;
  // The ends of the roll's green densities, and the rows with enough film.
  let running = 0; let first = -1; let last = -1;
  for (let row = 0; row < LAYER_GREEN_BINS; row++) {
    const before = running;
    running += rows[row].weight;
    if (running / all < END_SHARE || before / all > 1 - END_SHARE) continue;
    if (rows[row].weight / all < MIN_BIN_SHARE) continue;
    if (first < 0) first = row;
    last = row;
  }
  if (first < 0 || last - first < 6) return null;
  const kept = rows.slice(first, last + 1).filter((entry) => entry.weight / all >= MIN_BIN_SHARE);
  if (kept.length < 6) return null;
  const green = kept.map((entry) => entry.green);
  const own = increasing(smoothed(kept.map((entry) => entry.median), 1.5));
  const x0 = own[0]; const x1 = own[own.length - 1];
  if (!(x1 - x0 > 0.05)) return null;
  const y = [];
  for (let i = 0; i < LAYER_NODES; i++) {
    const x = x0 + (x1 - x0) * i / (LAYER_NODES - 1);
    const mapped = interpolate(own, green, x);
    y.push(round4(Math.min(x + SHIFT_MAX, Math.max(x - SHIFT_MAX, mapped))));
  }
  for (let i = 1; i < y.length; i++) y[i] = Math.max(y[i], round4(y[i - 1] + 1e-4));
  return { curve: { x0: round4(x0), x1: round4(x1), y }, departure: round4(departureFromLine(own, green)) };
}

/**
 * The roll's layer curves from its frames' density tables
 * (accumulateLayerHistograms), or null: too few frames, a channel without
 * range, layers that still agree up to a straight line, or a departure no
 * film has (LAYER_MAX_DEPARTURE). Every frame
 * weighs the same, whatever its size.
 *
 * Returns { version, id, frames, r: { x0, x1, y[] }, b: {...}, departure:
 * { r, b } }: a curve maps the channel's density x in [x0, x1] to the green
 * density the roll's neutral has there.
 */
export function buildLayerCurves(frames, { minFrames = LAYER_MIN_FRAMES, minDeparture = LAYER_MIN_DEPARTURE, maxDeparture = LAYER_MAX_DEPARTURE } = {}) {
  const usable = (Array.isArray(frames) ? frames : []).filter((f) => f && f.total > 0 && f.rg && f.bg);
  if (usable.length < minFrames) return null;
  const cells = LAYER_GREEN_BINS * LAYER_BINS;
  const pooled = { rg: new Float64Array(cells), bg: new Float64Array(cells) };
  for (const frame of usable) {
    const scale = 1 / frame.total;
    for (const key of ['rg', 'bg']) {
      const from = frame[key]; const to = pooled[key];
      for (let i = 0; i < cells; i++) if (from[i]) to[i] += from[i] * scale;
    }
  }
  const red = curveFromTable(pooled.rg);
  const blue = curveFromTable(pooled.bg);
  if (!red || !blue) return null;
  const r = red.curve; const b = blue.curve;
  const departure = { r: red.departure, b: blue.departure };
  if (Math.max(departure.r, departure.b) < minDeparture) return null;
  if (Math.max(departure.r, departure.b) > maxDeparture) return null;
  return {
    version: LAYER_CURVE_VERSION,
    id: curveId([r.x0, r.x1, ...r.y, b.x0, b.x1, ...b.y]),
    frames: usable.length,
    r, b, departure
  };
}

function sanitizeCurve(value) {
  if (!value || typeof value !== 'object') return null;
  const x0 = Number(value.x0); const x1 = Number(value.x1);
  if (!Number.isFinite(x0) || !Number.isFinite(x1) || !(x1 > x0) || x0 < -1 || x1 > LAYER_DENSITY_MAX + 1) return null;
  if (!Array.isArray(value.y) || value.y.length < 2 || value.y.length > 257) return null;
  const y = [];
  for (const entry of value.y) {
    const n = Number(entry);
    if (!Number.isFinite(n) || n < -2 || n > LAYER_DENSITY_MAX + 2) return null;
    if (y.length && n < y[y.length - 1]) return null;
    y.push(n);
  }
  return { x0, x1, y };
}

/** A stored record as buildLayerCurves returns it, or null. */
export function sanitizeLayerCurves(value) {
  if (!value || typeof value !== 'object' || value.version !== LAYER_CURVE_VERSION) return null;
  const r = sanitizeCurve(value.r); const b = sanitizeCurve(value.b);
  if (!r || !b) return null;
  const departure = value.departure && typeof value.departure === 'object' ? value.departure : {};
  return {
    version: LAYER_CURVE_VERSION,
    // The identity follows the numbers, so an edited file cannot alias a cache.
    id: curveId([r.x0, r.x1, ...r.y, b.x0, b.x1, ...b.y]),
    frames: Number.isFinite(Number(value.frames)) ? Math.max(0, Math.round(Number(value.frames))) : 0,
    r, b,
    departure: {
      r: Number.isFinite(Number(departure.r)) ? Number(departure.r) : 0,
      b: Number.isFinite(Number(departure.b)) ? Number(departure.b) : 0
    }
  };
}

/** The curve's density for the channel density `x`. */
export function evalLayerCurve(curve, x) {
  const { x0, x1, y } = curve;
  const last = y.length - 1;
  const step = (x1 - x0) / last;
  if (x <= x0) {
    const slope = Math.min(SLOPE_MAX, Math.max(SLOPE_MIN, (y[Math.min(last, 3)] - y[0]) / (step * Math.min(last, 3))));
    return y[0] + (x - x0) * slope;
  }
  if (x >= x1) {
    const from = Math.max(0, last - 3);
    const slope = Math.min(SLOPE_MAX, Math.max(SLOPE_MIN, (y[last] - y[from]) / (step * (last - from))));
    return y[last] + (x - x1) * slope;
  }
  const position = (x - x0) / step;
  const index = Math.min(last - 1, Math.floor(position));
  return y[index] + (y[index + 1] - y[index]) * (position - index);
}

/**
 * One channel's 16-bit table: the film-base gain, then the layer curve (none
 * for green). Value 0 stays 0.
 */
export function layerCurveLut(gain, curve) {
  const lut = new Uint16Array(65536);
  for (let v = 1; v <= PIXEL_MAX_16; v++) {
    const compensated = v * gain;
    let out = compensated;
    if (curve) {
      const density = -Math.log10(compensated / PIXEL_MAX_16);
      out = PIXEL_MAX_16 * Math.pow(10, -evalLayerCurve(curve, density));
    }
    lut[v] = Math.max(0, Math.min(PIXEL_MAX_16, Math.round(out)));
  }
  return lut;
}

/**
 * What the diagnosis shows: per layer, the largest shift the curve makes
 * against a straight line and where the layer sits against green in the
 * thin and the dense third of the roll (density, in the plane's encoding).
 */
export function describeLayerCurves(curves) {
  const safe = sanitizeLayerCurves(curves);
  if (!safe) return null;
  const lean = (curve) => {
    const span = curve.x1 - curve.x0;
    const at = (t) => { const x = curve.x0 + span * t; return evalLayerCurve(curve, x) - x; };
    return { thin: round4(at(1 / 6)), dense: round4(at(5 / 6)) };
  };
  return { frames: safe.frames, r: { departure: safe.departure.r, ...lean(safe.r) }, b: { departure: safe.departure.b, ...lean(safe.b) } };
}
