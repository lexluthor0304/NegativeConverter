import { fitDensityResponse, inverseResponse } from './densityResponse.js';
// On a base-compensated 16-bit negative, estimate the red and blue responses
// of achromatic material as functions of green. A hue that fills the frame
// should not become the white-balance target. All counters are additive,
// including across row bands. No pixels are retained.
const BANDS = 64;
const RADIUS = 80;
const STEP = 64;
const STRIDE = 2 * RADIUS + 1;
const MAX = 65535;
const HIST = 4096;

export function createAxisStats() {
  return {
    range: Array.from({ length: 3 }, () => new Uint32Array(HIST)),
    red: new Uint32Array(BANDS * STRIDE),
    blue: new Uint32Array(BANDS * STRIDE),
    count: new Uint32Array(BANDS),
    green: new Float64Array(BANDS),
    chroma: new Float64Array(64 * 6),
    total: 0
  };
}

export function mergeAxisStats(target, source) {
  function add(to, from) {
    for (let i = 0; i < to.length; i++) to[i] += from[i];
  }
  for (let c = 0; c < 3; c++) add(target.range[c], source.range[c]);
  for (const key of ['red', 'blue', 'count', 'green', 'chroma']) add(target[key], source[key]);
  target.total += source.total;
}

export function observeAxis(stats, r, g, b) {
  stats.range[0][r >>> 4]++;
  stats.range[1][g >>> 4]++;
  stats.range[2][b >>> 4]++;
  stats.total++;
  // Keep saturated colours for the output range, but never as grey anchors.
  if (Math.min(r, g, b) < 512 || Math.max(r, g, b) > MAX - 512) return;
  const dr = r - g, db = b - g;
  const limit = Math.min(RADIUS * STEP, 512 + 0.10 * g);
  // Opposing dye shifts can place red and blue on different sides of
  // green. Keep each channel close to the anchor and cap their total span.
  if (Math.max(Math.abs(dr), Math.abs(db)) > limit || Math.abs(r - b) > 1.6 * limit) return;
  const band = g >>> 10;
  const center = band * STRIDE + RADIUS;
  stats.red[center + Math.round(dr / STEP)]++;
  stats.blue[center + Math.round(db / STEP)]++;
  stats.count[band]++;
  stats.green[band] += g;
}

function quantileIndex(hist, start, rank) {
  let i = start;
  while (i < hist.length - 1 && rank >= hist[i]) rank -= hist[i++];
  return i - start;
}

function median(values) {
  values.sort((a, b) => a - b);
  const mid = values.length >>> 1;
  return (values[mid] + values[(values.length - 1) >>> 1]) / 2;
}

// Theil–Sen on band medians. Each tone has one vote. Ignore short baselines
// where quantisation and grain can dominate the slope.
function fit(points, key) {
  const slopes = [];
  for (const a of points) for (const b of points) {
    if (b.g - a.g >= 4096) slopes.push((b[key] - a[key]) / (b.g - a.g));
  }
  const slope = median(slopes);
  const offset = median(points.map(p => p[key] - slope * p.g));
  const errors = points.map(p => Math.abs(p[key] - slope * p.g - offset));
  const line = { gain: 1 + slope, offset };
  const usable = Math.abs(slope) <= 0.12 && Math.abs(offset) <= 1536 && median(errors) <= 192;
  // A line with a large intercept can look accurate in midtones, but clip
  // a channel in the shadows. Only compare against a line we can apply.
  // A bounded curve must still predict the held-out tones in either case.
  const identity = { gain: 1, offset: 0 };
  const response = fitDensityResponse(points, key, usable ? line : identity);
  if (response) return { ...identity, response };
  return usable ? line : null;
}

function anchors(stats) {
  const points = [];
  let support = 0;
  for (let i = 0; i < BANDS; i++) {
    const n = stats.count[i];
    if (n < Math.max(8, stats.total * 0.00025)) continue;
    const delta = hist => (quantileIndex(hist, i * STRIDE, (n - 1) / 2) - RADIUS) * STEP;
    points.push({ band: i, g: stats.green[i] / n, r: delta(stats.red), b: delta(stats.blue) });
    support += n;
  }
  return support >= stats.total * 0.015 ? points : [];
}

function limits(stats, model) {
  return stats.range.map(hist => ({
    min: quantileIndex(hist, 0, Math.floor(stats.total * model.whiteThreshold)) * 16,
    max: quantileIndex(hist, 0, stats.total - 1 - Math.floor(stats.total * model.blackThreshold)) * 16 + 15,
  }));
}

export function axisLevels(stats, model) {
  if (!stats || stats.total < 128) return null;
  const points = anchors(stats);
  if (points.length < 6) return null;
  return calibratedLevels(points, limits(stats, model), stats.range, stats.total);
}

// Retain a small histogram and band medians for the duration of a roll
// analysis only. Neither pixels nor these observations enter the recipe.
export function axisEvidence(stats, model) {
  if (!stats || stats.total < 128) return null;
  const range = stats.range.map(hist => {
    const out = new Float64Array(256);
    for (let i = 0; i < HIST; i++) out[i >>> 4] += hist[i] / stats.total;
    return out;
  });
  return { points: anchors(stats), limits: limits(stats, model), range };
}

// A frame gets one vote per tone, independent of resolution and neutral
// area. A sky, a close-up of grass or one mismeasured base cannot define a
// whole roll's response. Caller has already rejected incompatible bases.
export function rollAxisLevels(frames) {
  if (frames.length < 3 || frames.some(f => !f)) return null;
  const bands = Array.from({ length: BANDS }, () => []);
  for (const frame of frames) for (const p of frame.points) bands[p.band].push(p);
  const points = [];
  for (const candidates of bands) {
    if (candidates.length < Math.max(2, Math.ceil(frames.length / 3))) continue;
    const centre = key => median(candidates.map(p => p[key]));
    const r = centre('r'), b = centre('b');
    const agree = candidates.filter(p => Math.max(Math.abs(p.r - r), Math.abs(p.b - b)) <= 384);
    if (agree.length <= candidates.length / 2 || agree.length < 2) continue;
    points.push({ g: median(agree.map(p => p.g)), r, b });
  }
  if (points.length < 6) return null;
  const range = [0, 1, 2].map(() => new Float64Array(256));
  for (const f of frames) for (let c = 0; c < 3; c++) {
    for (let i = 0; i < 256; i++) range[c][i] += f.range[c][i];
  }
  const bounds = range.map((_, c) => {
    const sorted = key => frames.map(f => f.limits[c][key]).sort((a, b) => a - b);
    const trim = Math.floor(frames.length * 0.2);
    return { min: sorted('min')[trim], max: sorted('max')[frames.length - 1 - trim] };
  });
  return calibratedLevels(points, bounds, range, frames.length);
}

function calibratedLevels(points, bounds, range, total) {
  if (points.at(-1).g - points[0].g < 10240) return null;
  // A compact cluster in the middle of a scan can predict its own held-out
  // medians while explaining almost none of a channel's shadows. A single
  // range would then lift the dark end of that channel across the frame.
  // Guard against extrapolating more than the observed span in both the
  // anchors and the narrowest channel. A wide wedge still supports a scene
  // dominated by one hue, and a naturally low-contrast grey still qualifies.
  const extent = Math.max(...bounds.map(c => c.max)) - Math.min(...bounds.map(c => c.min));
  const anchorSpan = points.at(-1).g - points[0].g;
  const narrowest = Math.min(...bounds.map(c => c.max - c.min));
  if (Math.max(narrowest, anchorSpan) * 2 < extent) return null;

  const lines = [fit(points, 'r'), { gain: 1, offset: 0 }, fit(points, 'b')];
  if (lines.includes(null)) return null;

  // Express all robust ranges on the reference axis before finding common
  // clip points. A non-linear channel maps those points with its 16-bit LUT.
  let low = Infinity, high = -Infinity, floor = 0, ceiling = MAX;
  for (const [c, { gain, offset, response }] of lines.entries()) {
    const { min, max } = bounds[c];
    low = Math.min(low, response ? inverseResponse(response, min) : (min - offset) / gain);
    high = Math.max(high, response ? inverseResponse(response, max) : (max - offset) / gain);
    floor = Math.max(floor, -offset / gain);
    ceiling = Math.min(ceiling, (MAX - offset) / gain);
  }
  if (floor - low > 512 || high - ceiling > 512) return null;
  low = Math.max(floor, low - 128);
  high = Math.min(ceiling, high + 128);
  if (high - low < 8192) return null;

  let sum = 0;
  const channels = lines.map(({ gain, offset, response }, c) => {
    const whitePointOrigin = Math.round(low * gain + offset);
    const blackPointOrigin = Math.round(high * gain + offset);
    const scale = 1 / (blackPointOrigin - whitePointOrigin);
    const hist = range[c], width = 65536 / hist.length;
    for (let i = 0; i < hist.length; i++) {
      if (!hist[i]) continue;
      const centre = (i + 0.5) * width - 0.5;
      const value = response ? inverseResponse(response, centre) : centre;
      sum += hist[i] * Math.max(0, Math.min(1, (value - whitePointOrigin) * scale));
    }
    return { whitePointOrigin, blackPointOrigin, settingName: ['ToneCurvePV2012Red', 'ToneCurvePV2012Green', 'ToneCurvePV2012Blue'][c],
      ...(response ? { densityResponse: response } : {}) };
  });
  const meanPoint = 1 - sum / (3 * total);
  return channels.map(channel => ({ ...channel, meanPoint }));
}
